use super::{without_comments, without_trailing_commas, EcmaResolver, ImportResolver};
use crate::code_index::test_project::{TestProject, FIXTURE};
use std::path::Path;

/// Where `source` leads from a file of the fixture project, as a path inside
/// the project.
fn resolved(from: &str, source: &str) -> Option<String> {
    let root = Path::new(FIXTURE);
    let target = EcmaResolver::new(root).file_for(&root.join(from), source)?;
    let inside = target.strip_prefix(root).expect("a file of the project");
    Some(inside.to_string_lossy().into_owned())
}

fn file(path: &str) -> Option<String> {
    Some(path.to_string())
}

#[test]
fn a_relative_path_gets_the_usual_extensions() {
    assert_eq!(
        resolved("src/main.ts", "./math/sum"),
        file("src/math/sum.ts")
    );
    assert_eq!(
        resolved("src/main.ts", "./shapes/Square"),
        file("src/shapes/Square.tsx")
    );
    assert_eq!(
        resolved("src/math/average.ts", "./sum"),
        file("src/math/sum.ts")
    );
    assert_eq!(
        resolved("src/legacy/tool.js", "./lib/helper"),
        file("src/legacy/lib/helper.js")
    );
}

#[test]
fn a_path_with_its_extension_is_taken_as_it_is() {
    assert_eq!(
        resolved("src/main.ts", "./math/sum.ts"),
        file("src/math/sum.ts")
    );
    assert_eq!(
        resolved("src/main.ts", "./legacy/tool.js"),
        file("src/legacy/tool.js")
    );
}

#[test]
fn a_javascript_extension_also_means_the_typescript_file() {
    assert_eq!(
        resolved("src/legacy/tool.js", "../math/sum.js"),
        file("src/math/sum.ts")
    );
    assert_eq!(
        resolved("src/main.ts", "./shapes/Square.js"),
        file("src/shapes/Square.tsx")
    );
}

#[test]
fn a_folder_means_its_index_file() {
    assert_eq!(
        resolved("src/main.ts", "./shapes"),
        file("src/shapes/index.ts")
    );
    assert_eq!(
        resolved("src/main.ts", "./math/"),
        file("src/math/index.ts")
    );
    assert_eq!(resolved("src/math/sum.ts", "."), file("src/math/index.ts"));
    assert_eq!(resolved("src/math/sum.ts", ".."), None);
}

#[test]
fn parent_folders_are_followed() {
    assert_eq!(
        resolved("src/views/Panel.tsx", "../math/sum"),
        file("src/math/sum.ts")
    );
    assert_eq!(
        resolved("src/legacy/lib/helper.js", "../../client"),
        file("src/client.ts")
    );
}

#[test]
fn an_alias_from_the_extended_config_is_followed() {
    assert_eq!(resolved("src/main.ts", "@/math"), file("src/math/index.ts"));
    assert_eq!(
        resolved("src/views/Panel.tsx", "@/shapes/Square"),
        file("src/shapes/Square.tsx")
    );
    assert_eq!(
        resolved("src/views/Panel.tsx", "@/math/sum"),
        file("src/math/sum.ts")
    );
}

#[test]
fn an_alias_without_a_star_matches_exactly() {
    assert_eq!(
        resolved("src/main.ts", "@shapes"),
        file("src/shapes/index.ts")
    );
    assert_eq!(resolved("src/main.ts", "@shapes/circle"), None);
}

#[test]
fn the_nearest_config_decides() {
    // `src/legacy/jsconfig.json` has a `baseUrl` and no aliases.
    assert_eq!(
        resolved("src/legacy/tool.js", "lib/helper"),
        file("src/legacy/lib/helper.js")
    );
    assert_eq!(resolved("src/legacy/tool.js", "@/math"), None);
    assert_eq!(resolved("src/main.ts", "lib/helper"), None);
}

#[test]
fn a_base_url_is_tried_for_a_plain_name() {
    assert_eq!(resolved("src/main.ts", "src/client"), file("src/client.ts"));
}

#[test]
fn what_cannot_be_followed_resolves_to_nothing() {
    assert_eq!(resolved("src/main.ts", "./nowhere"), None);
    assert_eq!(resolved("src/main.ts", "some-library"), None);
    assert_eq!(resolved("src/main.ts", "@scope/package/part"), None);
    assert_eq!(resolved("src/main.ts", "/etc/hosts"), None);
    assert_eq!(resolved("src/main.ts", "./math/sum.css"), None);
    assert_eq!(resolved("src/main.ts", ""), None);
}

#[test]
fn a_path_out_of_the_project_resolves_to_nothing() {
    assert_eq!(
        resolved("src/main.ts", "../../project/src/client"),
        file("src/client.ts")
    );
    // A TypeScript file of this repository, six folders up from the fixture's `src`.
    let outside = "../../../../../../src/lib/codeNavigation/types";
    assert!(Path::new(FIXTURE)
        .join("src")
        .join(outside)
        .with_extension("ts")
        .is_file());
    assert_eq!(resolved("src/main.ts", outside), None);
}

#[test]
fn an_installed_library_resolves_to_nothing() {
    let project = TestProject::copy();
    project.write(
        "node_modules/some-library/index.ts",
        "export const useThing = 1;\n",
    );
    project.write("src/vendor.ts", "export const vendored = 1;\n");
    let resolver = EcmaResolver::new(&project.root);
    let from = project.root.join("src/main.ts");
    assert_eq!(
        resolver.file_for(&from, "../node_modules/some-library/index"),
        None
    );
    assert_eq!(resolver.file_for(&from, "some-library"), None);
    assert!(resolver.file_for(&from, "./vendor").is_some());
}

#[test]
fn a_changed_config_is_read_again() {
    let project = TestProject::copy();
    let resolver = EcmaResolver::new(&project.root);
    let from = project.root.join("src/main.ts");
    assert_eq!(resolver.file_for(&from, "~/client"), None);

    project.write(
        "tsconfig.json",
        r#"{ "compilerOptions": { "paths": { "~/*": ["./src/*"] } } }"#,
    );
    // Not told yet: the old answer stands.
    assert_eq!(resolver.file_for(&from, "~/client"), None);
    assert!(!resolver.file_changed(&project.root.join("src/main.ts")));
    assert!(resolver.file_changed(&project.root.join("tsconfig.json")));
    assert_eq!(
        resolver.file_for(&from, "~/client"),
        Some(project.root.join("src/client.ts"))
    );
    // Without `baseUrl`, `paths` count from the file that states them.
    assert_eq!(resolver.file_for(&from, "@/math"), None);
}

#[test]
fn a_config_may_have_comments_and_trailing_commas() {
    let text = r#"{
  // why "this" is here
  "extends": "./base.json", /* and
  this */
  "compilerOptions": {
    "paths": { "@/*": ["./src/*",], },
    "url": "http://example.test/a,]",
  },
}"#;
    let plain = without_trailing_commas(&without_comments(text));
    let json: serde_json::Value = serde_json::from_str(&plain).expect("plain JSON");
    assert_eq!(json["extends"], "./base.json");
    assert_eq!(json["compilerOptions"]["paths"]["@/*"][0], "./src/*");
    assert_eq!(json["compilerOptions"]["url"], "http://example.test/a,]");
}

#[test]
fn a_config_that_is_not_json_means_no_aliases() {
    let project = TestProject::copy();
    project.write("tsconfig.json", "{ not json");
    let resolver = EcmaResolver::new(&project.root);
    let from = project.root.join("src/main.ts");
    assert_eq!(resolver.file_for(&from, "@/math"), None);
    assert!(resolver.file_for(&from, "./math/sum").is_some());
}
