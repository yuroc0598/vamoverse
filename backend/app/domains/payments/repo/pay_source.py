LOAD_SOURCE = """SELECT u.id AS "userId", u.display_name AS name, pr.venmo_handle AS "venmoHandle", pr.venmo_qr AS "venmoQr", pr.zelle_qr AS "zelleQr", pr.zelle_contact AS "zelleContact",
       pr.takes_cash AS "takesCash", pr.charges_enabled AS "chargesEnabled", pr.stripe_account_id IS NOT NULL AS "hasAccount", pr.pay_setup_at IS NOT NULL AS "paySetUp"
     FROM providers pr JOIN users u ON u.id = pr.user_id WHERE pr.id = $1"""
