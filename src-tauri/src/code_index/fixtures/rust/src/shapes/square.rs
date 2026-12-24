use super::circle::{self, Circle};

pub struct Square {
    pub side: f64,
}

pub fn around(given: &Circle) -> Square {
    let unit = circle::unit();
    Square {
        side: unit.radius + given.radius,
    }
}
