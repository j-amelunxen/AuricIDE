use super::render;
use crate::shapes::*;

#[test]
fn renders() {
    let text = render(&circle::unit());
    assert!(text.ends_with(&SIDES.to_string()));
}
