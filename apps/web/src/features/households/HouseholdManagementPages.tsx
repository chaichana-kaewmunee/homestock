import { useCallback, useEffect, useState, type FormEvent } from "react";
import { useNavigate } from "react-router-dom";
import { Trash2 } from "lucide-react";
import type {
  AuditLogDTO,
  HouseholdMemberDTO,
  HouseholdRole,
  InvitationDTO,
  PaginationMeta,
} from "@homestock/shared";
import {
  Alert,
  Button,
  Card,
  ConfirmDialog,
  Input,
  Modal,
  PageHeader,
  Select,
  Skeleton,
} from "../../components/ui/index";
import { apiRequest, ApiClientError } from "../../lib/api";
import { formatDate, formatDateTime } from "../../lib/date";
import { useApp } from "../../lib/context";
import { useI18n } from "../../lib/i18n";

export function MembersPage() {
  const { activeHousehold, user, refreshHouseholds, lastWsEvent } = useApp();
  const { t } = useI18n();
  const navigate = useNavigate();
  const [members, setMembers] = useState<HouseholdMemberDTO[]>([]);
  const [invitations, setInvitations] = useState<InvitationDTO[]>([]);
  const [inviteMeta, setInviteMeta] = useState<PaginationMeta | null>(null);
  const [invitePage, setInvitePage] = useState(1);
  const [auditLogs, setAuditLogs] = useState<AuditLogDTO[]>([]);
  const [auditMeta, setAuditMeta] = useState<PaginationMeta | null>(null);
  const [auditPage, setAuditPage] = useState(1);
  const [invitedEmail, setInvitedEmail] = useState("");
  const [role, setRole] = useState<"member" | "admin">("member");
  const [createdToken, setCreatedToken] = useState<string | null>(null);
  const [tokenCopied, setTokenCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [memberToRemove, setMemberToRemove] = useState<HouseholdMemberDTO | null>(
    null
  );
  const [removing, setRemoving] = useState(false);
  const [selectedLog, setSelectedLog] = useState<AuditLogDTO | null>(null);
  const [loading, setLoading] = useState(true);

  const actorRole = activeHousehold?.role;
  const canManage = actorRole === "owner" || actorRole === "admin";
  const isOwner = actorRole === "owner";

  const ownerCount = members.filter((m) => m.role === "owner").length;

  const canModifyTarget = (target: HouseholdMemberDTO): boolean => {
    if (!canManage) return false;
    if (target.userId === user?.id && ownerCount <= 1) {
      return false;
    }
    if (isOwner) return true;
    // Admins cannot modify or remove owners
    return target.role !== "owner";
  };

  const canSelfLeave = (target: HouseholdMemberDTO): boolean =>
    target.userId === user?.id && !(target.role === "owner" && ownerCount <= 1);

  const load = useCallback(async () => {
    if (!activeHousehold) return;
    setLoading(true);
    setError(null);
    try {
      const mRes = await apiRequest<HouseholdMemberDTO[]>(
        `/api/households/${activeHousehold.id}/members`
      );
      setMembers(mRes.data);

      if (canManage) {
        const [iRes, aRes] = await Promise.all([
          apiRequest<InvitationDTO[], PaginationMeta>(
            `/api/households/${activeHousehold.id}/invitations?page=${invitePage}&pageSize=20`
          ),
          apiRequest<AuditLogDTO[], PaginationMeta>(
            `/api/households/${activeHousehold.id}/audit-logs?page=${auditPage}&pageSize=20`
          ),
        ]);
        setInvitations(iRes.data);
        setInviteMeta(iRes.meta);
        setAuditLogs(aRes.data);
        setAuditMeta(aRes.meta);
      }
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err.message
          : "Unable to load household members."
      );
    } finally {
      setLoading(false);
    }
  }, [activeHousehold, canManage, invitePage, auditPage]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (
      lastWsEvent &&
      lastWsEvent.householdId === activeHousehold?.id &&
      lastWsEvent.event === "household.member.updated"
    ) {
      void load();
    }
  }, [lastWsEvent, activeHousehold?.id, load]);

  const handleRoleChange = async (
    member: HouseholdMemberDTO,
    newRole: HouseholdRole
  ) => {
    if (!activeHousehold || newRole === member.role) return;
    setError(null);
    setFeedback(null);
    try {
      await apiRequest(
        `/api/households/${activeHousehold.id}/members/${member.userId}`,
        {
          method: "PATCH",
          body: JSON.stringify({ role: newRole }),
        }
      );
      setFeedback(`Updated ${member.name}'s role to ${newRole}.`);
      await load();
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err.message
          : "Unable to update member role."
      );
    }
  };

  const handleRemoveMember = async () => {
    if (!activeHousehold || !memberToRemove) return;
    const leavingSelf = memberToRemove.userId === user?.id;
    setRemoving(true);
    setError(null);
    setFeedback(null);
    try {
      await apiRequest(
        `/api/households/${activeHousehold.id}/members/${memberToRemove.userId}`,
        { method: "DELETE" }
      );
      setMemberToRemove(null);
      if (leavingSelf) {
        await refreshHouseholds();
        navigate("/households");
        return;
      }
      setFeedback(`Removed ${memberToRemove.name} from the household.`);
      await load();
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err.message
          : "Unable to remove member."
      );
      setMemberToRemove(null);
    } finally {
      setRemoving(false);
    }
  };

  const handleInvite = async (e: FormEvent) => {
    e.preventDefault();
    if (!activeHousehold) return;
    setError(null);
    setFeedback(null);
    setCreatedToken(null);
    try {
      const res = await apiRequest<{
        invitation: InvitationDTO;
        inviteToken?: string;
      }>(`/api/households/${activeHousehold.id}/invitations`, {
        method: "POST",
        body: JSON.stringify({ invitedEmail, role, expiresInDays: 7 }),
      });
      setInvitedEmail("");
      setTokenCopied(false);
      if (res.data.inviteToken) {
        setCreatedToken(res.data.inviteToken);
      } else {
        setFeedback(
          "Invitation created and sent by email to the invited address."
        );
      }
      await load();
    } catch (err) {
      setError(
        err instanceof ApiClientError ? err.message : "Failed to invite member"
      );
    }
  };

  const revokeInvite = async (id: string) => {
    if (!activeHousehold) return;
    setError(null);
    try {
      await apiRequest(
        `/api/households/${activeHousehold.id}/invitations/${id}`,
        { method: "DELETE" }
      );
      await load();
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err.message
          : "Unable to revoke invitation."
      );
    }
  };

  return (
    <div className="space-y-6 max-w-4xl">
      <PageHeader
        title="Members & Invitations"
        subtitle={activeHousehold?.name}
      />
      {error && <Alert message={error} onDismiss={() => setError(null)} />}
      {feedback && (
        <Alert
          variant="success"
          message={feedback}
          onDismiss={() => setFeedback(null)}
        />
      )}
      {createdToken && (
        <div className="space-y-2">
          <Alert
            variant="success"
            message={`Invitation created! Share this one-time token: ${createdToken}`}
            onDismiss={() => {
              setCreatedToken(null);
              setTokenCopied(false);
            }}
          />
          <div className="flex items-center justify-between gap-2 text-xs text-stone-600 px-1">
            <span>Shown once only. Do not share in public channels.</span>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => {
                void navigator.clipboard?.writeText(createdToken);
                setTokenCopied(true);
              }}
            >
              {tokenCopied ? "Copied" : "Copy token"}
            </Button>
          </div>
        </div>
      )}

      <Card className="p-6">
        <h2 className="text-base font-semibold mb-4">Household Members</h2>
        {loading ? (
          <div className="space-y-3">
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-10 w-2/3" />
          </div>
        ) : (
        <div className="divide-y divide-stone-100">
          {members.map((m) => {
            const manageable = canModifyTarget(m);
            return (
              <div
                key={m.userId}
                className="flex flex-col gap-3 py-3 sm:flex-row sm:items-center sm:justify-between"
              >
                <div>
                  <div className="font-medium text-stone-900">
                    {m.name}
                    {m.userId === user?.id && (
                      <span className="ml-2 text-xs text-stone-500">(You)</span>
                    )}
                  </div>
                  <div className="text-xs text-stone-500">{m.email}</div>
                </div>
                <div className="flex items-center gap-2">
                  {manageable ? (
                    <select
                      aria-label={`Role for ${m.name}`}
                      value={m.role}
                      onChange={(e) =>
                        void handleRoleChange(m, e.target.value as HouseholdRole)
                      }
                      className="min-h-[34px] rounded-lg border border-stone-300 bg-surface px-2.5 py-1 text-xs font-medium capitalize text-stone-700"
                    >
                      <option value="member">Member</option>
                      <option value="admin">Admin</option>
                      {isOwner && <option value="owner">Owner</option>}
                    </select>
                  ) : (
                    <span className="rounded-full bg-stone-100 px-3 py-1 text-xs font-medium capitalize text-stone-700">
                      {m.role}
                    </span>
                  )}
                  {manageable ? (
                    <Button
                      variant="ghost"
                      size="sm"
                      aria-label={`Remove ${m.name}`}
                      onClick={() => setMemberToRemove(m)}
                    >
                      <Trash2 className="h-4 w-4 text-rose-600" />
                    </Button>
                  ) : (
                    canSelfLeave(m) && (
                      <Button
                        variant="secondary"
                        size="sm"
                        aria-label="Leave household"
                        onClick={() => setMemberToRemove(m)}
                      >
                        Leave
                      </Button>
                    )
                  )}
                </div>
              </div>
            );
          })}
        </div>
        )}
      </Card>

      {canManage && (
        <>
          <Card className="p-6">
            <h2 className="text-base font-semibold mb-4">Invite Member</h2>
            <form
              onSubmit={handleInvite}
              className="grid gap-3 sm:grid-cols-12 sm:items-end"
            >
              <div className="sm:col-span-6">
                <Input
                  label="Email address"
                  type="email"
                  required
                  value={invitedEmail}
                  onChange={(e) => setInvitedEmail(e.target.value)}
                />
              </div>
              <div className="sm:col-span-3">
                <Select
                  label="Role"
                  value={role}
                  onChange={(e) => setRole(e.target.value as "member" | "admin")}
                >
                  <option value="member">Member</option>
                  <option value="admin">Admin</option>
                </Select>
              </div>
              <div className="sm:col-span-3">
                <Button type="submit" className="w-full">
                  Send invite
                </Button>
              </div>
            </form>

            {invitations.length > 0 && (
              <div className="mt-5 divide-y divide-stone-100">
                {invitations.map((inv) => (
                  <div
                    key={inv.id}
                    className="flex items-center justify-between py-2.5 text-sm"
                  >
                    <div>
                      <span className="font-medium">{inv.invitedEmail}</span>
                      <span className="ml-2 text-xs text-stone-500">
                        ({inv.role}) ·{" "}
                        {inv.acceptedAt
                          ? "Accepted"
                          : inv.revokedAt
                            ? "Revoked"
                            : `Expires ${formatDate(inv.expiresAt)}`}
                      </span>
                    </div>
                    {!inv.acceptedAt && !inv.revokedAt && (
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => void revokeInvite(inv.id)}
                      >
                        {t("common.revoke")}
                      </Button>
                    )}
                  </div>
                ))}
              </div>
            )}
            {inviteMeta && inviteMeta.totalPages > 1 && (
              <div className="mt-4 flex items-center justify-between border-t border-stone-200 pt-3 text-sm">
                <span className="text-stone-600 tabular-nums">
                  Page {inviteMeta.page} of {inviteMeta.totalPages} ({inviteMeta.total} invitations)
                </span>
                <div className="flex gap-2">
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={invitePage <= 1}
                    onClick={() => setInvitePage((p) => p - 1)}
                  >
                    {t("common.previous")}
                  </Button>
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={invitePage >= inviteMeta.totalPages}
                    onClick={() => setInvitePage((p) => p + 1)}
                  >
                    {t("common.next")}
                  </Button>
                </div>
              </div>
            )}
          </Card>

          <Card className="p-6">
            <h2 className="text-base font-semibold mb-4">{t("members.auditLogs")}</h2>
            <div className="divide-y divide-stone-100 text-sm">
              {auditLogs.map((log) => (
                <div
                  key={log.id}
                  className="flex flex-col gap-1 py-2.5 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div>
                    <span className="font-mono text-xs bg-stone-100 px-2 py-0.5 rounded">
                      {log.action}
                    </span>
                    <span className="ml-2 text-stone-600">
                      {log.actorName ?? "System"}
                    </span>
                  </div>
                  <div className="flex items-center gap-3">
                    <span className="text-xs text-stone-400">
                      {formatDateTime(log.createdAt)}
                    </span>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => setSelectedLog(log)}
                    >
                      Details
                    </Button>
                  </div>
                </div>
              ))}
            </div>
            {auditMeta && auditMeta.totalPages > 1 && (
              <div className="mt-4 flex items-center justify-between border-t border-stone-200 pt-3 text-sm">
                <span className="text-stone-600 tabular-nums">
                  Page {auditMeta.page} of {auditMeta.totalPages} ({auditMeta.total} events)
                </span>
                <div className="flex gap-2">
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={auditPage <= 1}
                    onClick={() => setAuditPage((p) => p - 1)}
                  >
                    Previous
                  </Button>
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={auditPage >= auditMeta.totalPages}
                    onClick={() => setAuditPage((p) => p + 1)}
                  >
                    Next
                  </Button>
                </div>
              </div>
            )}
          </Card>
        </>
      )}

      <ConfirmDialog
        open={Boolean(memberToRemove)}
        title={
          memberToRemove?.userId === user?.id
            ? `Leave "${activeHousehold?.name ?? "household"}"?`
            : `Remove "${memberToRemove?.name ?? ""}"?`
        }
        description={
          memberToRemove?.userId === user?.id
            ? "You will lose access to this household immediately until invited again."
            : "They will lose access to this household immediately and be disconnected from real-time updates."
        }
        confirmLabel={
          memberToRemove?.userId === user?.id
            ? "Leave household"
            : "Remove member"
        }
        variant="danger"
        loading={removing}
        onConfirm={handleRemoveMember}
        onCancel={() => setMemberToRemove(null)}
      />

      <Modal
        open={Boolean(selectedLog)}
        title="Audit Log Details"
        onClose={() => setSelectedLog(null)}
      >
        {selectedLog && (
          <div className="space-y-3 text-sm">
            <div>
              <span className="font-medium text-stone-700">Action: </span>
              <span className="font-mono text-xs bg-stone-100 px-2 py-0.5 rounded">
                {selectedLog.action}
              </span>
            </div>
            <div>
              <span className="font-medium text-stone-700">Actor: </span>
              <span>{selectedLog.actorName ?? "System"}</span>
            </div>
            <div>
              <span className="font-medium text-stone-700">Resource: </span>
              <span>
                {selectedLog.resourceType}
                {selectedLog.resourceId ? ` (${selectedLog.resourceId})` : ""}
              </span>
            </div>
            <div>
              <span className="font-medium text-stone-700">Metadata:</span>
              <pre className="mt-1 overflow-x-auto rounded-lg bg-stone-100 p-3 text-xs text-stone-800">
                {JSON.stringify(selectedLog.metadata, null, 2)}
              </pre>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}

export function HouseholdSettingsPage() {
  const { activeHousehold, refreshHouseholds } = useApp();
  const { t } = useI18n();
  const navigate = useNavigate();
  const [name, setName] = useState(activeHousehold?.name ?? "");
  const [timezone, setTimezone] = useState(
    activeHousehold?.timezone ?? "Asia/Bangkok"
  );
  const [expiringSoonDays, setExpiringSoonDays] = useState(
    String(activeHousehold?.expiringSoonDays ?? 7)
  );
  const [message, setMessage] = useState<{
    variant: "success" | "error";
    text: string;
  } | null>(null);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    if (activeHousehold) {
      setName(activeHousehold.name);
      setTimezone(activeHousehold.timezone);
      setExpiringSoonDays(String(activeHousehold.expiringSoonDays));
    }
  }, [activeHousehold]);

  const canUpdate =
    activeHousehold?.role === "owner" || activeHousehold?.role === "admin";
  const canDelete = activeHousehold?.role === "owner";

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    if (!activeHousehold) return;
    setMessage(null);
    try {
      await apiRequest(`/api/households/${activeHousehold.id}`, {
        method: "PATCH",
        body: JSON.stringify({
          name,
          timezone,
          expiringSoonDays: Number(expiringSoonDays),
          ...(activeHousehold.version !== undefined
            ? { version: activeHousehold.version }
            : {}),
        }),
      });
      await refreshHouseholds();
      setMessage({ variant: "success", text: "Household settings saved." });
    } catch (err) {
      setMessage({
        variant: "error",
        text: err instanceof ApiClientError ? err.message : "Save failed",
      });
    }
  };

  const handleDelete = async () => {
    if (!activeHousehold) return;
    setDeleting(true);
    setMessage(null);
    try {
      await apiRequest(`/api/households/${activeHousehold.id}`, {
        method: "DELETE",
      });
      await refreshHouseholds();
      navigate("/households");
    } catch (err) {
      setMessage({
        variant: "error",
        text:
          err instanceof ApiClientError
            ? err.message
            : "Unable to delete household.",
      });
      setDeleteOpen(false);
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="max-w-2xl space-y-6">
      <PageHeader title={t("settings.title")} subtitle={activeHousehold?.name} />
      {message && (
        <Alert
          variant={message.variant}
          message={message.text}
          onDismiss={() => setMessage(null)}
        />
      )}
      <Card className="p-6">
        <form onSubmit={handleSave} className="space-y-4">
          <Input
            label="Household name"
            disabled={!canUpdate}
            value={name}
            onChange={(e) => setName(e.target.value)}
            required
          />
          <Input
            label="Timezone (IANA)"
            disabled={!canUpdate}
            value={timezone}
            onChange={(e) => setTimezone(e.target.value)}
            required
          />
          <Input
            label="Expiring soon threshold (days)"
            type="number"
            min="1"
            max="90"
            disabled={!canUpdate}
            value={expiringSoonDays}
            onChange={(e) => setExpiringSoonDays(e.target.value)}
            required
          />
          {canUpdate && <Button type="submit">Save settings</Button>}
        </form>
      </Card>

      {canDelete && (
        <Card className="p-6 border-rose-200 flex items-center justify-between">
          <div>
            <h2 className="text-base font-semibold text-rose-800">
              Delete Household
            </h2>
            <p className="text-sm text-stone-500">
              Permanently remove this household and all associated items.
            </p>
          </div>
          <Button variant="danger" onClick={() => setDeleteOpen(true)}>
            Delete
          </Button>
        </Card>
      )}

      <ConfirmDialog
        open={deleteOpen}
        title={`Delete "${activeHousehold?.name ?? "household"}"?`}
        description="This permanently deletes the household and all associated inventory, categories, notifications, and shopping list items. This action cannot be undone."
        confirmLabel="Delete household"
        variant="danger"
        loading={deleting}
        onConfirm={handleDelete}
        onCancel={() => setDeleteOpen(false)}
      />
    </div>
  );
}
