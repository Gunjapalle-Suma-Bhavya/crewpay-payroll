export async function writeAuditLog(client, { actorUserId = null, actorRole = null, entityType, entityId, action, details = {} }) {
  await client.query(
    `INSERT INTO audit_logs (actor_user_id, actor_role, entity_type, entity_id, action, details)
     VALUES ($1, $2, $3, $4, $5, $6::jsonb)`,
    [actorUserId, actorRole, entityType, String(entityId), action, JSON.stringify(details)]
  );
}
