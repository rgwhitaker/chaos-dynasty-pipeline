/* Expected: donors 150.00, fund spend 37.00, balance 113.00, owner 92.26. */
select
  coalesce(sum(amount_usd) filter (where entry_kind = 'contribution' and contributor_type = 'donor'), 0) as donors,
  coalesce(sum(amount_usd) filter (where entry_kind = 'expense'), 0) as fund_spend,
  coalesce(sum(amount_usd) filter (where entry_kind = 'contribution' and contributor_type = 'donor'), 0)
    - coalesce(sum(amount_usd) filter (where entry_kind = 'expense'), 0) as balance,
  coalesce(sum(amount_usd) filter (where entry_kind = 'contribution' and contributor_type = 'owner'), 0) as owner_total
from public.project_fund_ledger;
