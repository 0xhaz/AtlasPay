CREATE TABLE demo_entry_usage (
  period text NOT NULL CHECK(period IN ('minute','day')),
  window_start timestamptz NOT NULL,
  attempts integer NOT NULL CHECK(attempts>0),
  PRIMARY KEY(period,window_start)
);
