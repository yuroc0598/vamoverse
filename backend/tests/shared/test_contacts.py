from __future__ import annotations

import app.shared.contacts
from tests.shared._codec import run_table

CALLS = {
    "parseContacts": app.shared.contacts.parse_contacts,
}


def test_contacts_vectors():
    run_table(CALLS, "contacts")
