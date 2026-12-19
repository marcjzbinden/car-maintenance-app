BEGIN;

ALTER TABLE ONLY public.maintenance_items
  ADD COLUMN service_cost numeric(12, 2),
  ADD CONSTRAINT maintenance_items_service_cost_range_check
    CHECK (
      service_cost IS NULL
      OR service_cost BETWEEN 0 AND 9999999999.99
    );

COMMIT;
