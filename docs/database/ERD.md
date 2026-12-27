# HomeStock — Entity Relationship Diagram (ERD)

```mermaid
erDiagram
    users ||--o{ sessions : has
    users ||--o{ household_members : joins
    users ||--o{ invitations : creates
    users ||--o{ notification_preferences : configures
    users ||--o{ audit_logs : performs

    households ||--o{ household_members : contains
    households ||--o{ invitations : issues
    households ||--o{ categories : defines
    households ||--o{ inventory_items : stores
    households ||--o{ inventory_movements : records
    households ||--o{ notifications : generates
    households ||--o{ notification_preferences : scopes
    households ||--o{ notification_jobs : queues
    households ||--o{ shopping_list_items : tracks
    households ||--o{ audit_logs : audits

    categories ||--o{ inventory_items : classifies
    inventory_items ||--o{ inventory_movements : logs
    inventory_items ||--o{ notifications : triggers
    inventory_items ||--o{ shopping_list_items : links
    notifications ||--o{ notification_jobs : schedules
```

## Referential Integrity & ON DELETE Rationale

| Relationship | Constraint | ON DELETE | Rationale |
|---|---|---|---|
| `sessions.user_id -> users.id` | FK | `CASCADE` | Deleting a user removes all active sessions immediately. |
| `household_members.household_id -> households.id` | FK | `CASCADE` | Deleting a household removes its memberships. |
| `household_members.user_id -> users.id` | FK | `CASCADE` | Deleting a user removes their memberships. |
| `invitations.household_id -> households.id` | FK | `CASCADE` | Deleting a household invalidates pending invitations. |
| `invitations.created_by -> users.id` | FK | `SET NULL` | Preserve invitation history even if inviter account is removed. |
| `categories.household_id -> households.id` | FK | `CASCADE` | Categories belong strictly to a household. |
| `inventory_items.(household_id, category_id) -> categories.(household_id, id)` | Composite FK | `SET NULL` (nullable category_id) / app guard | Allows removing a category without deleting household inventory; prevents cross-household category links. |
| `inventory_movements.(household_id, inventory_item_id) -> inventory_items.(household_id, id)` | Composite FK | `CASCADE` | Movements are scoped strictly to an inventory item and household; archive (soft delete) is used in normal operations so history stays intact. |
| `inventory_movements.actor_user_id -> users.id` | FK | `SET NULL` | Retain immutable ledger entry if an actor account is deleted. |
| `notifications.(household_id, inventory_item_id) -> inventory_items.(household_id, id)` | Composite FK | `SET NULL` | Keep notification history even if item is later permanently deleted. |
| `notification_jobs.(household_id, notification_id) -> notifications.(household_id, id)` | Composite FK | `CASCADE` | Job is meaningless if its notification is purged. |
| `shopping_list_items.(household_id, inventory_item_id) -> inventory_items.(household_id, id)` | Composite FK | `SET NULL` | Keep shopping item text if linked inventory item is removed. |
| `audit_logs.household_id -> households.id` | FK | `SET NULL` | Preserve audit trail across household lifecycle. |
| `audit_logs.actor_user_id -> users.id` | FK | `SET NULL` | Preserve audit trail across user deletion. |
