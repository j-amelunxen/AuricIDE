use crate::shapes::{circle::Circle, Square as Quad, SIDES};
use crate::Circle as Disc;
use std::fmt::Write;

pub fn render(circle: &Circle) -> String {
    let mut text = String::new();
    let _ = write!(text, "{} {}", circle.area(), SIDES);
    text
}

pub fn pair(disc: Disc, quad: Quad) -> (Disc, Quad) {
    (disc, quad)
}

mod inline {
    use super::render;

    pub fn twice(circle: &super::Circle) -> String {
        render(circle) + &render(circle)
    }
}

#[cfg(test)]
#[path = "report_checks.rs"]
mod checks;
