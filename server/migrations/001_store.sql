-- One pharmacy per database. Each entity has its own row. Historical invoice
-- lines stay embedded to preserve names, tax rates and prices at posting time.
CREATE TABLE store (
  id text PRIMARY KEY CHECK (id='store'),
  profile jsonb NOT NULL, settings jsonb NOT NULL, invoice_counter integer NOT NULL DEFAULT 1
);
INSERT INTO store (id,profile,settings) VALUES ('store',
'{"storeId":"store","name":"MedStock","tagline":"","address":"","phone":"","gstin":"","drugLicenceNo":""}',
'{"invoicePrefix":"INV-","defaultGstPercent":12,"printGstBreakup":true,"autoFefoSelection":true,"thermalPaperWidth":"80mm","compactTables":false}');
CREATE TABLE staff (id text PRIMARY KEY, data jsonb NOT NULL);
CREATE UNIQUE INDEX staff_phone ON staff ((data->>'phone'));
CREATE TABLE credentials (id text PRIMARY KEY REFERENCES staff, password_hash text NOT NULL);
CREATE TABLE sessions (
  digest text PRIMARY KEY, staff_id text REFERENCES staff NOT NULL, expires_at timestamptz NOT NULL
);
CREATE INDEX session_staff ON sessions(staff_id);
CREATE TABLE medicines (id text PRIMARY KEY, data jsonb NOT NULL);
CREATE UNIQUE INDEX medicine_identity ON medicines (lower(data->>'brandName'),lower(data->>'manufacturer'),lower(data->>'strength'),lower(data->>'form'));
CREATE UNIQUE INDEX medicine_barcode ON medicines (lower(data->>'barcode')) WHERE data->>'barcode'<>'';
CREATE TABLE customers (id text PRIMARY KEY, data jsonb NOT NULL);
INSERT INTO customers VALUES ('walk-in','{"id":"walk-in","storeId":"store","name":"Walk-in","phone":"","address":"","creditBalancePaise":0,"totalPurchasesPaise":0,"isWalkIn":true}');
CREATE TABLE suppliers (id text PRIMARY KEY, data jsonb NOT NULL);
CREATE TABLE racks (id text PRIMARY KEY, data jsonb NOT NULL);
INSERT INTO racks SELECT code, jsonb_build_object('code',code,'name','Rack '||code,'shelves',3,'sectionsPerShelf',3,'description','') FROM unnest(ARRAY['A','B','C']) code;
CREATE TABLE batches (
  id text PRIMARY KEY, data jsonb NOT NULL,
  medicine_id text GENERATED ALWAYS AS (data->>'medicineId') STORED NOT NULL REFERENCES medicines,
  supplier_id text GENERATED ALWAYS AS (nullif(data->>'supplierId','')) STORED REFERENCES suppliers
);
CREATE UNIQUE INDEX batch_number ON batches(medicine_id, lower(data->>'batchNumber'));
CREATE TABLE locations (
  id text PRIMARY KEY, data jsonb NOT NULL,
  batch_id text GENERATED ALWAYS AS (data->>'batchId') STORED NOT NULL REFERENCES batches,
  section text GENERATED ALWAYS AS (data->>'sectionCode') STORED NOT NULL,
  quantity bigint GENERATED ALWAYS AS ((data->>'quantityBaseUnits')::bigint) STORED NOT NULL CHECK (quantity BETWEEN 0 AND 9007199254740991),
  UNIQUE (batch_id,section)
);
CREATE TABLE movements (
  id text PRIMARY KEY, data jsonb NOT NULL,
  batch_id text GENERATED ALWAYS AS (data->>'batchId') STORED NOT NULL REFERENCES batches,
  seq bigint GENERATED ALWAYS AS IDENTITY
);
CREATE INDEX movement_batch ON movements(batch_id,seq);
CREATE TABLE sales (
  id text PRIMARY KEY, data jsonb NOT NULL,
  customer_id text GENERATED ALWAYS AS (data->>'customerId') STORED NOT NULL REFERENCES customers,
  invoice_number text GENERATED ALWAYS AS (data->>'invoiceNumber') STORED NOT NULL UNIQUE,
  seq bigint GENERATED ALWAYS AS IDENTITY
);
CREATE INDEX sales_customer ON sales(customer_id);
CREATE TABLE purchases (
  id text PRIMARY KEY, data jsonb NOT NULL,
  supplier_id text GENERATED ALWAYS AS (data->>'supplierId') STORED NOT NULL REFERENCES suppliers,
  invoice_number text GENERATED ALWAYS AS (lower(data->>'invoiceNumber')) STORED NOT NULL,
  seq bigint GENERATED ALWAYS AS IDENTITY, UNIQUE(supplier_id,invoice_number)
);
CREATE TABLE expenses (id text PRIMARY KEY, data jsonb NOT NULL, seq bigint GENERATED ALWAYS AS IDENTITY);
CREATE TABLE payments (id text PRIMARY KEY, data jsonb NOT NULL, seq bigint GENERATED ALWAYS AS IDENTITY);
CREATE TABLE drafts (
  id text PRIMARY KEY, staff_id text REFERENCES staff NOT NULL, kind text NOT NULL CHECK (kind IN ('purchase','bill')),
  data jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE requests (
  staff_id text REFERENCES staff, key text NOT NULL, fingerprint text NOT NULL,
  result jsonb NOT NULL, created_at timestamptz DEFAULT now(), PRIMARY KEY(staff_id,key)
);
CREATE TABLE audit (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, staff_id text REFERENCES staff NOT NULL,
  path text NOT NULL, entity_id text, created_at timestamptz NOT NULL DEFAULT now()
);
