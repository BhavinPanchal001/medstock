-- Preserve existing drafts. Reads are scoped to the active staff member.
CREATE INDEX drafts_staff_recent ON drafts (staff_id, created_at DESC);
