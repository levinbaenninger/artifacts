-- Custom SQL migration file, put your code below! --
-- Rows written before the model have no events behind them: they would list but never open. No stage holds
-- real data yet (docs/plan-domain.md §6).
DELETE FROM `artifact`;
