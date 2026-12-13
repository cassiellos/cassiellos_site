BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

ALTER TABLE crm.finance_clients ADD COLUMN IF NOT EXISTS whatsapp text;
ALTER TABLE crm.push_notifications
  ADD COLUMN IF NOT EXISTS finance_entry_id uuid REFERENCES crm.finance_entries(id),
  ADD COLUMN IF NOT EXISTS finance_settlement_id uuid REFERENCES crm.finance_settlements(id),
  ADD COLUMN IF NOT EXISTS finance_due_date date;
ALTER TABLE crm.push_notifications DROP CONSTRAINT IF EXISTS push_notifications_kind_check;
ALTER TABLE crm.push_notifications ADD CONSTRAINT push_notifications_kind_check CHECK (
  (kind = 'lead_created' AND sequence = 1 AND lead_id IS NOT NULL) OR
  (kind = 'meeting_confirmed' AND sequence = 1 AND appointment_id IS NOT NULL) OR
  (kind = 'meeting_whatsapp_ready' AND sequence = 2 AND appointment_id IS NOT NULL) OR
  (kind = 'test' AND sequence = 1) OR
  (kind = 'finance_received' AND sequence = 1 AND finance_entry_id IS NOT NULL AND finance_settlement_id IS NOT NULL) OR
  (kind = 'finance_due' AND sequence = 1 AND finance_entry_id IS NOT NULL AND finance_due_date IS NOT NULL)
);
COMMIT;
