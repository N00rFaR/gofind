'use strict';
// The single list of report statuses. The database, the staff desk and the
// student tracker all read from here, so they can never disagree.
const STATUSES = [
  {
    id: 'submitted',
    label: 'Submitted',
    lost: 'Your report has been received. It is saved and visible to the Lost & Found team.',
    found: 'Thank you! Your report has been received and is visible to the Lost & Found team.',
  },
  {
    id: 'under_review',
    label: 'Under Review',
    lost: 'A staff member is reviewing your report and comparing it with items handed in.',
    found: 'A staff member is reviewing the item you reported.',
  },
  {
    id: 'possible_match',
    label: 'Possible Match Found',
    lost: 'Staff found an item that might be yours. It still needs to be checked — it is not confirmed yet.',
    found: 'Staff think they may have found the owner. They are checking it now.',
  },
  {
    id: 'ready_for_collection',
    label: 'Ready for Collection',
    lost: 'The item can be collected from the Lost & Found desk. Bring your AUI ID card — staff will ask you to confirm details before handing it over.',
    found: 'The item is with the Lost & Found desk and ready to be returned to its owner.',
  },
  {
    id: 'resolved',
    label: 'Resolved',
    lost: 'This report is closed. If you think this is a mistake, contact the Lost & Found desk.',
    found: 'This report is closed. Thank you for helping a member of the AUI community!',
  },
];

const STATUS_IDS = STATUSES.map((s) => s.id);
const byId = Object.fromEntries(STATUSES.map((s) => [s.id, s]));

function statusLabel(id) {
  return byId[id] ? byId[id].label : id;
}
function statusExplanation(id, type) {
  const s = byId[id];
  return s ? s[type === 'found' ? 'found' : 'lost'] : '';
}

module.exports = { STATUSES, STATUS_IDS, statusLabel, statusExplanation };
