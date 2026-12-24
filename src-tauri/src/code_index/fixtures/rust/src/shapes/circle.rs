pub struct Circle {
    pub radius: f64,
}

impl Circle {
    pub fn new(radius: f64) -> Self {
        Self { radius }
    }

    pub fn area(&self) -> f64 {
        super::SIDES as f64 * self.radius
    }
}

pub fn unit() -> Circle {
    Circle::new(1.0)
}
