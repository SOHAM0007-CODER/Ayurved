-- Cover the prescription-to-visit foreign key for future query performance.
create index prescriptions_visit_idx on clinic_private.prescriptions(visit_id);
