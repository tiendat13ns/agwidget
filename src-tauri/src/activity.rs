//! When you sent messages in Claude Code, for the Claude Code widget.
//! Reads the session files on this PC, but keeps only a number per message and its half hour, never text or names.

use serde::{Deserialize, Serialize};
use std::{
    collections::{BTreeMap, HashMap},
    fs,
    io::{BufRead, BufReader, Seek, SeekFrom},
    path::Path,
    sync::Mutex,
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};

/// A little over a year, in half hours
const KEEP: u32 = 371 * 48;

/// Claude Code deletes old sessions (after 30 days unless told otherwise), so what was counted once is kept here
#[derive(Serialize, Deserialize, Default)]
#[serde(default)]
struct Known {
    /// Session file -> how far it was read, and whether it marks what a person sent
    files: HashMap<u64, (u64, bool)>,
    /// Message -> half hours since 1970. A resumed session repeats messages, so they are told apart by their id
    messages: HashMap<u64, u32>,
}

#[derive(Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
struct Line {
    r#type: String,
    uuid: String,
    timestamp: String,
    is_meta: bool,
    is_sidechain: bool,
    is_compact_summary: bool,
    origin: Option<Origin>,
}

#[derive(Deserialize, Default)]
#[serde(default)]
struct Origin {
    kind: String,
}

/// FNV-1a: the same in every version, unlike the hasher of the standard library
fn number(text: &str) -> u64 {
    text.bytes().fold(0xcbf2_9ce4_8422_2325, |h, b| (h ^ b as u64).wrapping_mul(0x0100_0000_01b3))
}

/// "2026-12-23T04:44:00.003Z" -> half hours since 1970
fn half_hour(t: &str) -> Option<u32> {
    let n = |a: usize, b: usize| t.get(a..b)?.parse::<i64>().ok();
    let (y, m, d, h, min) = (n(0, 4)?, n(5, 7)?, n(8, 10)?, n(11, 13)?, n(14, 16)?);
    // days since 1970, counting years from March so that a leap day comes last
    let (y, m) = if m > 2 { (y, m - 3) } else { (y - 1, m + 9) };
    let days = 365 * y + y / 4 - y / 100 + y / 400 + (153 * m + 2) / 5 + d - 1 - 719_468;
    u32::try_from(days * 48 + h * 2 + min / 30).ok()
}

/// The new messages of one session file. Returns how far it was read.
fn read(file: &mut (impl BufRead + Seek), from: u64, marked: &mut bool, messages: &mut HashMap<u64, u32>) -> std::io::Result<u64> {
    let has = |line: &[u8], what: &str| memchr::memmem::find(line, what.as_bytes()).is_some();
    let (mut at, mut line, mut found) = (file.seek(SeekFrom::Start(from))?, Vec::new(), Vec::new());
    loop {
        line.clear();
        let n = file.read_until(b'\n', &mut line)?;
        if n == 0 || line.last() != Some(&b'\n') {
            break; // the rest of this line is still being written
        }
        at += n as u64;
        // most lines are answers and tool results: skip them unread. Quotes inside a text are escaped, so they do not match.
        if !has(&line, "\"type\":\"user\"") || has(&line, "\"toolUseResult\":") || has(&line, "\"type\":\"tool_result\"") {
            continue;
        }
        let Ok(l) = serde_json::from_slice::<Line>(&line) else { continue };
        if l.r#type != "user" || l.uuid.is_empty() || l.is_meta || l.is_sidechain || l.is_compact_summary {
            continue;
        }
        let person = l.origin.as_ref().map(|o| o.kind == "human");
        *marked |= person == Some(true);
        if let (Some(t), Some(true) | None) = (half_hour(&l.timestamp), person) {
            found.push((person.is_some(), number(&l.uuid), t));
        }
    }
    // older versions do not say who sent a message; where a file does, an unmarked one is a note such as "interrupted"
    messages.extend(found.into_iter().filter(|f| f.0 || !*marked).map(|(_, id, t)| (id, t)));
    Ok(at)
}

impl Known {
    fn update(&mut self, projects: &Path) -> Result<bool, String> {
        let folders = fs::read_dir(projects).map_err(|_| "missing")?;
        let (mut changed, mut files) = (false, HashMap::new());
        for f in folders.flatten().filter_map(|d| fs::read_dir(d.path()).ok()).flat_map(|d| d.flatten()) {
            let name = f.file_name().to_string_lossy().into_owned();
            // ".orphaned-" files are copies that Claude Code set aside
            if !name.ends_with(".jsonl") || name.contains(".orphaned-") {
                continue;
            }
            let id = number(&f.path().to_string_lossy());
            let (mut read_to, mut marked) = self.files.get(&id).copied().unwrap_or_default();
            // the size in the folder listing can be old while the file is open, so ask the file itself
            let Ok(size) = fs::metadata(f.path()).map(|m| m.len()) else { continue };
            if size < read_to {
                read_to = 0; // rewritten: messages that are already known do not count twice
            }
            if size > read_to {
                if let Ok(file) = fs::File::open(f.path()) {
                    let next = read(&mut BufReader::with_capacity(1 << 18, file), read_to, &mut marked, &mut self.messages);
                    changed |= next.as_ref().is_ok_and(|n| *n != read_to);
                    read_to = next.unwrap_or(read_to);
                }
            }
            files.insert(id, (read_to, marked));
        }
        self.files = files;
        Ok(changed)
    }

    fn per_half_hour(&self) -> BTreeMap<u32, u32> {
        let mut count = BTreeMap::new();
        for t in self.messages.values() {
            *count.entry(*t).or_default() += 1;
        }
        count
    }
}

static KNOWN: Mutex<Option<(Known, Instant)>> = Mutex::new(None);

/// Messages as [half hours since 1970, count]. The first call reads every session; later ones only what is new.
pub fn activity(projects: &Path, saved: &Path) -> Result<Vec<(u32, u32)>, String> {
    let mut lock = KNOWN.lock().unwrap_or_else(|e| e.into_inner());
    if lock.as_ref().is_none_or(|(_, at)| at.elapsed() > Duration::from_secs(25)) {
        let mut known = match lock.take() {
            Some((known, _)) => known,
            None => fs::read(saved).ok().and_then(|s| serde_json::from_slice(&s).ok()).unwrap_or_default(),
        };
        let now = SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| (d.as_secs() / 1800) as u32);
        known.messages.retain(|_, t| *t + KEEP > now);
        let done = known.update(projects);
        if done == Ok(true) {
            let next = saved.with_extension("tmp");
            let _ = fs::write(&next, serde_json::to_vec(&known).unwrap_or_default()).and_then(|_| fs::rename(&next, saved));
        }
        let empty = known.messages.is_empty();
        *lock = Some((known, Instant::now()));
        if empty {
            done?;
        }
    }
    Ok(lock.as_ref().map(|(known, _)| known.per_half_hour().into_iter().collect()).unwrap_or_default())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Cursor;

    const HUMAN: &str = r#""origin":{"kind":"human"}"#;

    fn line(id: &str, more: &str) -> String {
        format!("{{\"type\":\"user\",\"uuid\":\"{id}\",\"timestamp\":\"2026-12-23T04:44:00.003Z\",\"message\":{{\"content\":\"x\"}},{more}}}\n")
    }

    fn count(text: &str, from: u64, marked: bool, messages: &mut HashMap<u64, u32>) -> (u64, bool) {
        let mut marked = marked;
        let at = read(&mut Cursor::new(text), from, &mut marked, messages).unwrap();
        (at, marked)
    }

    #[test]
    fn times() {
        assert_eq!(half_hour("1970-01-01T00:00:00Z"), Some(0));
        assert_eq!(half_hour("2000-03-01T00:30:00Z"), Some(951_870_600 / 1800));
        assert_eq!(half_hour("2024-02-29T23:59:59Z"), Some(1_709_251_199 / 1800));
        assert_eq!(half_hour("2026-12-23T04:44:00.003Z"), Some(1_798_001_040 / 1800));
        assert!(half_hour("").is_none() && half_hour("not a date at all").is_none());
    }

    #[test]
    fn counts_what_a_person_sent() {
        let mut m = HashMap::new();
        let skipped = [r#""origin":{"kind":"task-notification"}"#, r#""isMeta":true"#, r#""isSidechain":true"#, r#""isCompactSummary":true"#, r#""toolUseResult":{}"#, r#""isMeta":false"#];
        let text = line("a", HUMAN) + &line("a", HUMAN) + "broken\n" + &skipped.iter().enumerate().map(|(i, s)| line(&format!("s{i}"), s)).collect::<String>()
            + &line("b", &format!("{HUMAN},\"note\":\"says \\\"toolUseResult\\\":\""));
        assert_eq!(count(&text, 0, false, &mut m), (text.len() as u64, true));
        assert_eq!(m.len(), 2);
    }

    #[test]
    fn older_versions_do_not_mark_messages() {
        let mut m = HashMap::new();
        count(&(line("a", r#""isMeta":false"#) + &line("t", r#""x":[{"type":"tool_result"}]"#)), 0, false, &mut m);
        assert_eq!(m.len(), 1);
        count(&line("interrupted", r#""isMeta":false"#), 0, true, &mut m);
        assert_eq!(m.len(), 1);
    }

    #[test]
    fn goes_on_where_it_stopped() {
        let (mut m, first, second) = (HashMap::new(), line("a", HUMAN), line("b", HUMAN));
        let half = format!("{first}{}", &second[..40]);
        assert_eq!(count(&half, 0, false, &mut m).0, first.len() as u64);
        assert_eq!(count(&format!("{first}{second}"), first.len() as u64, true, &mut m).0, (first.len() + second.len()) as u64);
        assert_eq!(m.len(), 2);
    }
}
