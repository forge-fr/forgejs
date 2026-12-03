# Authorization

> Enforce roles (RBAC), custom rules (ABAC), record ownership checks (anti-IDOR), and multi-tenant isolation in one place.

- **Section**: Authentication & Security
- **Packages**: @forge-fr/authorization
- **Version**: v1.1.0
- **Updated**: 2026-11-28
- **HTML URL**: https://github.com/forge-fr/forgejs/docs/security/authorization
- **Markdown URL**: https://github.com/forge-fr/forgejs/docs/security/authorization.md
- **Source**: https://github.com/forge-fr/forgejs/blob/main/docs/data-and-auth.md

## Roles, custom rules & multi-tenant boundaries

createAuthorizer() evaluates roles, explicit denials, custom attribute rules, and tenant matching consistently in both HTTP routes and domain services via authorizer.forActor(actor). Both string UUIDs and integer SQL primary keys (string | number) are supported in assertOwnership() and assertTenantIsolation(), along with custom forbidden error messages via { message }.

**File: `src/authz.ts`**

```ts
import {
  assertOwnership,
  createAuthorizer,
  definePolicy,
} from '@forge-fr/authorization';

const authorizer = createAuthorizer({
  enforceTenantIsolation: true,
  roles: {
    viewer: { permissions: ['invoice:read'] },
    billingAdmin: {
      inherits: ['viewer'],
      permissions: ['invoice:*'],
      deniedPermissions: ['invoice:delete'],
    },
  },
  policies: [
    definePolicy({
      name: 'deny-suspended-actor',
      effect: 'deny',
      actions: ['*'],
      condition: ({ actor }) => actor.attributes?.['suspended'] === true,
    }),
  ],
});

const billing = authorizer.forActor({
  subject: 10,
  tenantId: 42,
  roles: ['billingAdmin'],
  permissions: [],
  scopes: [],
});

const decision = await billing.evaluate('invoice:update', { tenantId: 42 });
assertOwnership(billing.actor, { ownerId: 10 }, { message: 'Only the invoice owner can edit this record' });
```
