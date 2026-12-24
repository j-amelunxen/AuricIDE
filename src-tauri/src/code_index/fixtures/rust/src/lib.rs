pub mod shapes;
mod report;
mod tools;

pub use shapes::circle::Circle;

pub fn describe() -> String {
    report::render(&Circle::new(1.0))
}
