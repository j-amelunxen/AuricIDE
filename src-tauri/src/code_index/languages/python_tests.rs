use crate::code_index::test_project::{files, leads_to};

#[test]
fn a_python_module_path_is_looked_up_from_the_project_root_and_from_src() {
    let from = "app/main.py";
    assert_eq!(
        leads_to("python", from, "app.shapes.circle"),
        files(&["app/shapes/circle.py"])
    );
    assert_eq!(
        leads_to("python", from, "helpers"),
        files(&["src/helpers.py"])
    );
}

#[test]
fn a_python_package_is_its_init_file() {
    assert_eq!(
        leads_to("python", "app/main.py", "app.shapes"),
        files(&["app/shapes/__init__.py"])
    );
}

#[test]
fn a_relative_python_import_starts_at_the_package_of_the_file() {
    assert_eq!(
        leads_to("python", "app/main.py", "."),
        files(&["app/__init__.py"])
    );
    assert_eq!(
        leads_to("python", "app/main.py", ".settings"),
        files(&["app/settings.py"])
    );
    assert_eq!(
        leads_to("python", "app/shapes/circle.py", "..settings"),
        files(&["app/settings.py"])
    );
    assert_eq!(
        leads_to("python", "app/shapes/__init__.py", ".circle"),
        files(&["app/shapes/circle.py"])
    );
}

#[test]
fn a_python_module_that_is_not_in_the_project_leads_nowhere() {
    assert_eq!(leads_to("python", "app/main.py", "os"), files(&[]));
    assert_eq!(
        leads_to("python", "app/main.py", "missing.place"),
        files(&[])
    );
    assert_eq!(leads_to("python", "app/main.py", "....far"), files(&[]));
}
