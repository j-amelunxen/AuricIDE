use super::{IndexState, IndexStatus, ReportedStatus};
use std::sync::{Arc, Mutex};

#[test]
fn the_listener_hears_of_a_change_and_not_of_a_status_that_stays_as_it_is() {
    let heard: Arc<Mutex<Vec<IndexStatus>>> = Arc::default();
    let record = heard.clone();
    let status = ReportedStatus::new("/workspace", move |status| {
        record.lock().unwrap().push(status.clone())
    });
    status.set(|status| status.state = IndexState::Scanning);
    status.set(|status| status.state = IndexState::Scanning);
    status.set(|_| {});
    let heard = heard.lock().unwrap();
    assert_eq!(heard.len(), 1, "{heard:?}");
    assert_eq!(heard[0].state, IndexState::Scanning);
}
