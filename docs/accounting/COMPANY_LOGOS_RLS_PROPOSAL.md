# Company logos storage RLS — proposal only

`proposals/company-logos-rls.sql` is not applied. Do not copy it into `migrations/`. The live policies are still `migrations/20260611120000_company_logos_storage_rls.sql` and `migrations/20260601150000_company_logos_storage_rls.sql`: any authenticated user can SELECT, INSERT, UPDATE, and DELETE objects in the `company-logos` bucket.

## What the proposal changes

The app stores a logo at `{companyId}/logo.{ext}` (`src/app/utils/companyLogoUpload.ts`). The proposal keeps that path and limits each policy with `split_part(name, '/', 1) = get_user_company_id()::text`. `get_user_company_id()` already exists. A user in company A would no longer read or replace company B's logo.

## Impact

- Logo upload and display for the signed-in company stay the same path.
- A user who is not in that company loses direct storage access to that object.
- No table, journal, or balance changes.
- Service-role jobs that bypass RLS are unchanged.

## Compatibility

- Existing objects already use `{companyId}/logo.{ext}`. The predicate matches that first path segment.
- An object whose name has no slash would stop matching. The uploader does not create those names.
- Apply only after a staging read of one logo per company still renders for that company's user and does not render for a user in another company.

## Rollback

Re-apply the current policies from `migrations/20260611120000_company_logos_storage_rls.sql` (any authenticated user on the bucket). Do not drop the bucket. Do not delete objects.
