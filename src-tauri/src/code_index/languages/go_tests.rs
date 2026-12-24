use crate::code_index::languages::LanguageSpec;
use crate::code_index::test_project::{files, leads_to, TestProject, FIXTURE};
use std::path::Path;

#[test]
fn a_go_import_of_the_own_module_leads_to_the_files_of_the_folder() {
    assert_eq!(
        leads_to("go", "main.go", "example.com/kit/shapes"),
        files(&["shapes/circle.go", "shapes/math.go"])
    );
    assert_eq!(
        leads_to("go", "shapes/circle.go", "example.com/kit"),
        files(&["main.go"])
    );
}

#[test]
fn a_go_import_from_the_standard_library_or_another_module_leads_nowhere() {
    assert_eq!(leads_to("go", "main.go", "fmt"), files(&[]));
    assert_eq!(
        leads_to("go", "main.go", "example.com/other/lib"),
        files(&[])
    );
    assert_eq!(leads_to("go", "main.go", "example.com/kitchen"), files(&[]));
}

#[test]
fn the_files_of_a_go_folder_share_their_names() {
    let root = Path::new(FIXTURE).with_file_name("go");
    let spec = LanguageSpec::for_path("circle.go").unwrap();
    let mates = spec
        .resolver(&root)
        .shares_names_with(&root.join("shapes/circle.go"));
    assert_eq!(
        mates,
        [
            root.join("shapes/math.go"),
            root.join("shapes/math_test.go")
        ]
    );
    // A language whose files stand alone shares nothing.
    let spec = LanguageSpec::for_path("main.py").unwrap();
    let root = Path::new(FIXTURE).with_file_name("python");
    let mates = spec
        .resolver(&root)
        .shares_names_with(&root.join("app/main.py"));
    assert!(mates.is_empty());
}

#[test]
fn a_changed_go_mod_is_a_changed_configuration() {
    let project = TestProject::copy_of("go");
    let spec = LanguageSpec::for_path("main.go").unwrap();
    let resolver = spec.resolver(&project.root);
    let main = project.root.join("main.go");
    assert_eq!(resolver.resolve(&main, "example.com/kit/shapes").len(), 2);
    project.write("go.mod", "module example.com/set\n");
    assert!(resolver.file_changed(&project.root.join("go.mod")));
    assert!(resolver.resolve(&main, "example.com/kit/shapes").is_empty());
    assert_eq!(resolver.resolve(&main, "example.com/set/shapes").len(), 2);
}
