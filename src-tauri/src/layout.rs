//! Where widgets go: pure arithmetic, no Windows calls. Test alone with `rustc --test src-tauri/src/layout.rs`.

/// x, y, width, height in physical pixels
pub type Rect = [i32; 4];

fn overlap(a: i32, a_len: i32, b: i32, b_len: i32) -> bool {
    a < b + b_len && b < a + a_len
}

pub fn touches(a: &Rect, b: &Rect) -> bool {
    overlap(a[0], a[2], b[0], b[2]) && overlap(a[1], a[3], b[1], b[3])
}

fn keep_inside(pos: (i32, i32), size: (i32, i32), s: &Rect) -> (i32, i32) {
    (pos.0.clamp(s[0], (s[0] + s[2] - size.0).max(s[0])), pos.1.clamp(s[1], (s[1] + s[3] - size.1).max(s[1])))
}

/// Resize `me`, which keeps its top edge and its nearest side of the screen.
/// Widgets below it, or beside it on the growing side, move by the same amount, so nothing is covered.
/// Returns the new position of `me` and of every widget in `others`.
pub fn arrange(me: Rect, size: (i32, i32), others: &[Rect], screen: Rect) -> ((i32, i32), Vec<(i32, i32)>) {
    let [x, y, w, h] = me;
    let (dx, dy) = (size.0 - w, size.1 - h);
    let grows_right = x - screen[0] <= screen[0] + screen[2] - x - w;
    let mine = keep_inside((if grows_right { x } else { x - dx }, y), size, &screen);
    let moved = others
        .iter()
        .map(|o| {
            let [ox, oy, ow, oh] = *o;
            if !touches(o, &screen) {
                return (ox, oy); // on another monitor
            }
            let to = if overlap(ox, ow, x, w) && oy >= y + h {
                (ox, oy + dy)
            } else if overlap(oy, oh, y, h) && grows_right && ox >= x + w {
                (ox + dx, oy)
            } else if overlap(oy, oh, y, h) && !grows_right && ox + ow <= x {
                (ox - dx, oy)
            } else {
                return (ox, oy);
            };
            keep_inside(to, (ow, oh), &screen)
        })
        .collect();
    (mine, moved)
}

/// The first free spot for a new widget: down the right side of `screen`, then further left.
pub fn place(size: (i32, i32), others: &[Rect], screen: Rect, gap: i32) -> (i32, i32) {
    let [sx, sy, sw, sh] = screen;
    let (mut rights, mut tops) = (vec![sx + sw - gap], vec![sy + gap]);
    for o in others {
        rights.extend([o[0] + o[2], o[0] - gap]);
        tops.push(o[1] + o[3] + gap);
    }
    let mut spots: Vec<_> = rights.iter().flat_map(|r| tops.iter().map(move |t| (r - size.0, *t))).collect();
    spots.sort_by_key(|&(x, y)| (-x, y));
    let m = gap / 2; // a little closer than usual is fine, as the user may have placed things by hand
    let free = |&(x, y): &(i32, i32)| {
        let me = [x - m, y - m, size.0 + 2 * m, size.1 + 2 * m];
        x >= sx && x + size.0 <= sx + sw && y >= sy && y + size.1 <= sy + sh && !others.iter().any(|o| touches(&me, o))
    };
    spots.into_iter().find(free).unwrap_or((sx + gap, sy + gap))
}

/// Is enough of a widget at `pos` visible to grab it?
pub fn visible((x, y): (i32, i32), monitors: &[Rect]) -> bool {
    monitors.iter().any(|m| x + 60 > m[0] && y + 20 > m[1] && x + 60 < m[0] + m[2] && y + 60 < m[1] + m[3])
}

/// Where widgets go after monitors changed, given the place the user chose for each and its size.
/// A widget goes back to its place if a monitor is there, else to a free spot on `main`.
pub fn settle(widgets: &[((i32, i32), (i32, i32))], monitors: &[Rect], main: Rect, gap: i32) -> Vec<(i32, i32)> {
    let mut placed: Vec<Rect> = Vec::new();
    let mut result: Vec<_> = widgets
        .iter()
        .map(|&(home, size)| {
            let m = monitors.iter().find(|m| visible(home, std::slice::from_ref(*m)))?;
            let (x, y) = keep_inside(home, size, m);
            let me = [x, y, size.0, size.1];
            if placed.iter().any(|p| touches(p, &me)) {
                return None; // the scale changed, and a neighbor now needs this space
            }
            placed.push(me);
            Some((x, y))
        })
        .collect();
    for (spot, &(_, size)) in result.iter_mut().zip(widgets).filter(|(s, _)| s.is_none()) {
        let (x, y) = place(size, &placed, main, gap);
        placed.push([x, y, size.0, size.1]);
        *spot = Some((x, y));
    }
    result.into_iter().flatten().collect()
}

/// While dragging: pull `me` to the screen edges, and to the edges of other widgets, when it is within `near` pixels.
/// `gap` is the space kept to a screen edge or between neighbors.
pub fn snap(me: Rect, screen: Rect, others: &[Rect], gap: i32, near: i32) -> (i32, i32) {
    let axis = |i: usize| {
        let (j, len) = (1 - i, me[i + 2]);
        let mut spots = vec![screen[i] + gap, screen[i] + screen[i + 2] - gap - len];
        for o in others.iter().filter(|o| touches(o, &screen)) {
            spots.extend([o[i], o[i] + o[i + 2] - len]); // line up the edges
            if overlap(o[j], o[j + 2], me[j] - near, me[j + 2] + 2 * near) {
                spots.extend([o[i] + o[i + 2] + gap, o[i] - gap - len]); // sit next to it
            }
        }
        spots.into_iter().filter(|s| (s - me[i]).abs() <= near).min_by_key(|s| (s - me[i]).abs()).unwrap_or(me[i])
    };
    (axis(0), axis(1))
}

#[cfg(test)]
mod tests {
    use super::*;
    const SCREEN: Rect = [0, 0, 1920, 1152];
    const STACK: [Rect; 3] = [[1564, 16, 340, 176], [1564, 208, 340, 176], [1564, 400, 340, 176]];

    #[test]
    fn taller_pushes_the_stack_down_and_wider_grows_away_from_the_edge() {
        let (me, others) = arrange(STACK[0], (500, 276), &STACK[1..], SCREEN);
        assert_eq!(me, (1404, 16));
        assert_eq!(others, [(1564, 308), (1564, 500)]);
    }

    #[test]
    fn unplugging_a_monitor_moves_only_its_widgets_and_plugging_it_in_brings_them_back() {
        let second = [1920, 0, 2560, 1440];
        let widgets = [((1564, 16), (340, 176)), ((3000, 700), (340, 176)), ((2000, 16), (162, 162))];
        let alone = settle(&widgets, &[SCREEN], SCREEN, 16);
        assert_eq!(alone[0], (1564, 16));
        let rects: Vec<Rect> = alone.iter().zip(&widgets).map(|(p, w)| [p.0, p.1, w.1 .0, w.1 .1]).collect();
        for (i, r) in rects.iter().enumerate() {
            assert!(r[0] >= 0 && r[1] >= 0 && r[0] + r[2] <= 1920 && r[1] + r[3] <= 1152, "{r:?}");
            assert!(!rects[..i].iter().any(|o| touches(o, r)), "{rects:?}");
        }
        assert_eq!(settle(&widgets, &[SCREEN, second], SCREEN, 16), widgets.map(|w| w.0));
    }

    #[test]
    fn a_larger_scale_keeps_widgets_on_the_screen_and_apart() {
        let widgets = [((1564, 16), (510, 264)), ((1564, 208), (510, 264))];
        let to = settle(&widgets, &[SCREEN], SCREEN, 24);
        assert_eq!(to[0], (1410, 16));
        assert!(!touches(&[to[0].0, to[0].1, 510, 264], &[to[1].0, to[1].1, 510, 264]), "{to:?}");
    }

    #[test]
    fn same_size_changes_nothing() {
        let (me, others) = arrange(STACK[1], (340, 176), &[STACK[0], STACK[2]], SCREEN);
        assert_eq!((me, others), ((1564, 208), vec![(1564, 16), (1564, 400)]));
    }

    #[test]
    fn a_neighbor_on_the_growing_side_moves_sideways() {
        let (clock, battery) = ([1564, 592, 162, 162], [1742, 592, 162, 162]);
        let (me, others) = arrange(battery, (262, 162), &[clock], SCREEN);
        assert_eq!((me, others[0]), ((1642, 592), (1464, 592)));
        // left half of the screen: grows to the right
        let (me, others) = arrange([16, 16, 162, 162], (262, 162), &[[194, 16, 162, 162]], SCREEN);
        assert_eq!((me, others[0]), ((16, 16), (294, 16)));
    }

    #[test]
    fn stays_on_screen_and_leaves_other_monitors_alone() {
        let second = [2000, 900, 340, 176];
        let (me, others) = arrange([1564, 900, 340, 176], (340, 320), &[second], SCREEN);
        assert_eq!((me, others[0]), ((1564, 832), (2000, 900)));
    }

    #[test]
    fn snaps_to_the_corner_and_to_neighbors() {
        assert_eq!(snap([1570, 9, 340, 176], SCREEN, &[], 16, 10), (1564, 16));
        // below another widget: same left edge, one gap apart
        assert_eq!(snap([1558, 214, 340, 176], SCREEN, &STACK[..1], 16, 10), (1564, 208));
        // to the left of another widget: same top edge, one gap apart
        assert_eq!(snap([1202, 20, 340, 176], SCREEN, &STACK[..1], 16, 10), (1208, 16));
    }

    #[test]
    fn a_new_widget_goes_below_the_others_then_to_the_next_column() {
        assert_eq!(place((340, 176), &[], SCREEN, 16), (1564, 16));
        assert_eq!(place((162, 162), &STACK, SCREEN, 16), (1742, 592));
        // a hole in the column is used first
        assert_eq!(place((340, 176), &[STACK[0], STACK[2]], SCREEN, 16), (1564, 208));
        // no room below: next to the column
        assert_eq!(place((340, 700), &STACK, SCREEN, 16), (1208, 16));
        // nothing fits: still on the screen
        assert_eq!(place((340, 176), &[SCREEN], SCREEN, 16), (16, 16));
    }

    #[test]
    fn does_not_snap_from_far_away_or_to_another_monitor() {
        assert_eq!(snap([800, 500, 340, 176], SCREEN, &STACK, 16, 10), (800, 500));
        assert_eq!(snap([800, 605, 340, 176], SCREEN, &[[2000, 600, 340, 176]], 16, 10), (800, 605));
    }
}
