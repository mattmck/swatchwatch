"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type {
  AdminUserListItem,
  AdminUserListQuery,
  AdminUserListResponse,
  AdminUserMergeResponse,
  AdminUserSort,
  AdminUserState,
} from "swatchwatch-shared";
import { getAdminUser, getCurrentUserId, listAdminUsers, mergeAdminUsers } from "@/lib/api";
import { useConfirm } from "@/components/confirm-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { formatDateTime, UserDetailDialog } from "./user-detail-dialog";

const NUMERIC_ID_PATTERN = /^\d+$/;
export const USERS_PAGE_SIZE = 50;
const SEARCH_DEBOUNCE_MS = 300;

/** Filter/sort/page state of the user table; `"all"` means no filter. */
export interface UserTableFilters {
  q: string;
  role: "all" | "user" | "admin";
  state: "all" | AdminUserState;
  sort: AdminUserSort;
  dir: "asc" | "desc";
  page: number;
}

export const DEFAULT_USER_TABLE_FILTERS: UserTableFilters = {
  q: "",
  role: "all",
  state: "all",
  sort: "created",
  dir: "desc",
  page: 0,
};

/**
 * Map table filters to the `GET /api/users-admin` query (server-side search, issue #45).
 *
 * @param filters Current table filter state.
 * @returns The API query with `"all"` filters omitted and the page turned into an offset.
 */
export function buildUserListQuery(filters: UserTableFilters): AdminUserListQuery {
  const query: AdminUserListQuery = {
    sort: filters.sort,
    dir: filters.dir,
    limit: USERS_PAGE_SIZE,
    offset: filters.page * USERS_PAGE_SIZE,
  };
  const q = filters.q.trim();
  if (q) query.q = q;
  if (filters.role !== "all") query.role = filters.role;
  if (filters.state !== "all") query.state = filters.state;
  return query;
}

/**
 * Human-readable "41–60 of 75" range for the pager.
 *
 * @param page Zero-based page index.
 * @param shown Rows on the current page.
 * @param total Rows matching the filters.
 */
export function describePageRange(page: number, shown: number, total: number): string {
  if (total === 0 || shown === 0) return `0 of ${total}`;
  const start = page * USERS_PAGE_SIZE + 1;
  return `${start}–${start + shown - 1} of ${total}`;
}

/**
 * Parse and validate source/target user IDs for account merges.
 *
 * @param sourceRaw Raw source ID input value.
 * @param targetRaw Raw target ID input value.
 * @returns Parsed IDs or a user-facing validation error message.
 */
function parseMergeIds(
  sourceRaw: string,
  targetRaw: string
): { source: number; target: number } | { error: string } {
  const sourceValue = sourceRaw.trim();
  const targetValue = targetRaw.trim();

  if (!NUMERIC_ID_PATTERN.test(sourceValue) || !NUMERIC_ID_PATTERN.test(targetValue)) {
    return { error: "Enter both user IDs as numbers. The number is under each name in the list." };
  }

  const source = Number.parseInt(sourceValue, 10);
  const target = Number.parseInt(targetValue, 10);

  if (source <= 0 || target <= 0) {
    return { error: "User IDs must be positive numbers." };
  }

  if (source === target) {
    return { error: "The two user IDs must be different." };
  }

  return { source, target };
}

/**
 * Fetch one page of users and update the component state holders.
 *
 * @param params.listUsers API request function.
 * @param params.query Server-side search/filter/sort/page query.
 * @param params.isCurrent False once the tab is unmounted or a newer load has started; the answer is then dropped.
 * @param params.setIsLoading Setter for loading state.
 * @param params.setLoadError Setter for load error message.
 * @param params.setResult Setter for the page of users and the filtered total.
 */
export async function loadUsersState(params: {
  listUsers: typeof listAdminUsers;
  query: AdminUserListQuery;
  isCurrent: () => boolean;
  setIsLoading: (loading: boolean) => void;
  setLoadError: (message: string | null) => void;
  setResult: (result: AdminUserListResponse) => void;
}): Promise<void> {
  const { listUsers: listUsersFn, query, isCurrent, setIsLoading, setLoadError, setResult } = params;

  try {
    if (isCurrent()) {
      setIsLoading(true);
      setLoadError(null);
    }
    const response = await listUsersFn(query);
    if (isCurrent()) {
      setResult(response);
    }
  } catch (error) {
    if (isCurrent()) {
      setLoadError(error instanceof Error ? error.message : "Failed to load users");
    }
  } finally {
    if (isCurrent()) {
      setIsLoading(false);
    }
  }
}

/** "Ada Lovelace (ada@example.com), #12" for lists and confirmations. */
export function describeUser(user: Pick<AdminUserListItem, "userId" | "displayName" | "email" | "handle">): string {
  const address = user.email ?? user.handle;
  const who = user.displayName ? (address ? `${user.displayName} (${address})` : user.displayName) : address;
  return who ? `${who}, #${user.userId}` : `#${user.userId}`;
}

/** What an admin confirms before a merge: which person goes and which stays, by name (#705). */
export function mergeConfirmation(source: AdminUserListItem, target: AdminUserListItem) {
  const polishes = (count: number) => `${count} ${count === 1 ? "polish" : "polishes"}`;
  return {
    title: "Merge these accounts?",
    deleted: `${describeUser(source)}, ${polishes(source.inventoryCount)}`,
    kept: `${describeUser(target)}, ${polishes(target.inventoryCount)}`,
    description:
      "The deleted account's collection and sign-in move to the one you keep. Its share links stop working. This cannot be undone.",
  };
}

/** What the list says once an admin has deleted an account (#1214). */
export function deletedNotice(user: Pick<AdminUserListItem, "userId" | "displayName" | "email" | "handle">): string {
  return `Deleted ${describeUser(user)}. Their sign-in in Entra is not touched.`;
}

/**
 * The page to show after a row of `page` was deleted: the one before, when that row was the last
 * one on a later page, so the list never lands on an empty page.
 */
export function pageAfterDelete(page: number, rowsOnPage: number): number {
  return page > 0 && rowsOnPage <= 1 ? page - 1 : page;
}

/**
 * Validate, confirm, and execute an admin merge operation.
 *
 * @param params.sourceUserId Raw source ID input.
 * @param params.targetUserId Raw target ID input.
 * @param params.confirm Confirmation gate, given both ids; a rejection is shown as the merge error.
 * @param params.mergeUsers API call to execute merge.
 * @param params.refreshUsers Callback to refresh the users table.
 * @param params.setMergeError Setter for merge error state.
 * @param params.setMergePending Setter for in-flight merge state.
 * @param params.setLastMergeResult Setter for latest merge result.
 * @param params.setSourceUserId Setter for source input field.
 * @param params.setTargetUserId Setter for target input field.
 */
export async function handleMergeAction(params: {
  sourceUserId: string;
  targetUserId: string;
  confirm: (ids: { source: number; target: number }) => boolean | Promise<boolean>;
  mergeUsers: typeof mergeAdminUsers;
  refreshUsers: () => Promise<void>;
  setMergeError: (message: string | null) => void;
  setMergePending: (pending: boolean) => void;
  setLastMergeResult: (result: AdminUserMergeResponse | null) => void;
  setSourceUserId: (value: string) => void;
  setTargetUserId: (value: string) => void;
}): Promise<void> {
  const parsed = parseMergeIds(params.sourceUserId, params.targetUserId);
  if ("error" in parsed) {
    params.setMergeError(parsed.error);
    return;
  }

  try {
    params.setMergePending(true);
    params.setMergeError(null);
    if (!(await params.confirm(parsed))) return;
    const response = await params.mergeUsers({
      sourceUserId: parsed.source,
      targetUserId: parsed.target,
    });
    params.setLastMergeResult(response);
    params.setSourceUserId("");
    params.setTargetUserId("");
    await params.refreshUsers();
  } catch (error) {
    params.setMergeError(error instanceof Error ? error.message : "Failed to merge users");
  } finally {
    params.setMergePending(false);
  }
}

function StateBadge({ user }: { user: AdminUserListItem }) {
  return user.state === "suspended" ? (
    <Badge variant="destructive">Suspended</Badge>
  ) : (
    <Badge variant="secondary">Active</Badge>
  );
}

/**
 * Admin UI for user management (issue #45): server-side searchable, filterable, sortable user
 * table, a per-user detail dialog (edit handle, suspend/reactivate, identities, audit history,
 * delete account #1214), and duplicate-account merges.
 *
 * @returns The User Management tab panel.
 */
export function UsersTab() {
  const mountedRef = useRef(true);
  const latestLoadRef = useRef(0);
  const { confirm, dialog: confirmDialog } = useConfirm();
  const [filters, setFilters] = useState<UserTableFilters>(DEFAULT_USER_TABLE_FILTERS);
  const [searchInput, setSearchInput] = useState("");
  const [result, setResult] = useState<AdminUserListResponse>({ users: [], total: 0 });
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [selectedUserId, setSelectedUserId] = useState<number | null>(null);
  const [currentUserId, setCurrentUserId] = useState<number | null>(null);
  const [sourceUserId, setSourceUserId] = useState("");
  const [targetUserId, setTargetUserId] = useState("");
  const [mergeError, setMergeError] = useState<string | null>(null);
  const [mergePending, setMergePending] = useState(false);
  const [lastMergeResult, setLastMergeResult] = useState<AdminUserMergeResponse | null>(null);
  const [deleteNotice, setDeleteNotice] = useState<string | null>(null);

  /**
   * Load the current page from the admin API and synchronize loading/error state.
   */
  const loadUsers = useCallback(async () => {
    // A slower answer for an earlier search, filter or page must not replace the current list.
    const load = ++latestLoadRef.current;
    await loadUsersState({
      listUsers: listAdminUsers,
      query: buildUserListQuery(filters),
      isCurrent: () => mountedRef.current && load === latestLoadRef.current,
      setIsLoading,
      setLoadError,
      setResult,
    });
  }, [filters]);

  useEffect(() => {
    mountedRef.current = true;
    void loadUsers();
    return () => {
      mountedRef.current = false;
    };
  }, [loadUsers]);

  useEffect(() => {
    void getCurrentUserId({ admin: true })
      .then((id) => {
        if (mountedRef.current) setCurrentUserId(id);
      })
      .catch(() => undefined);
  }, []);

  // Debounce the search box into the server-side `q` filter (back to the first page).
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setFilters((current) => (current.q === searchInput ? current : { ...current, q: searchInput, page: 0 }));
    }, SEARCH_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  function updateFilter<K extends keyof UserTableFilters>(key: K, value: UserTableFilters[K]) {
    setFilters((current) => ({ ...current, [key]: value, page: key === "page" ? (value as number) : 0 }));
  }

  /**
   * Validate and run a user merge after explicit admin confirmation.
   */
  async function handleMerge() {
    await handleMergeAction({
      sourceUserId,
      targetUserId,
      confirm: async ({ source, target }) => {
        const [from, into] = await Promise.all([getAdminUser(source), getAdminUser(target)]);
        const question = mergeConfirmation(from.user, into.user);
        return confirm({
          title: question.title,
          description: question.description,
          details: (
            <dl className="space-y-2 text-sm">
              <div>
                <dt className="font-medium text-destructive">Delete</dt>
                <dd className="break-words">{question.deleted}</dd>
              </div>
              <div>
                <dt className="font-medium">Keep</dt>
                <dd className="break-words">{question.kept}</dd>
              </div>
            </dl>
          ),
          confirmLabel: "Merge and delete",
          destructive: true,
        });
      },
      mergeUsers: mergeAdminUsers,
      refreshUsers: loadUsers,
      setMergeError,
      setMergePending,
      setLastMergeResult,
      setSourceUserId,
      setTargetUserId,
    });
  }

  const { users, total } = result;
  const hasNextPage = (filters.page + 1) * USERS_PAGE_SIZE < total;

  /** The detail panel deleted an account: close it, say so, and show the list without it. */
  function handleDeleted(user: AdminUserListItem) {
    setSelectedUserId(null);
    setDeleteNotice(deletedNotice(user));
    const page = pageAfterDelete(filters.page, users.length);
    if (page !== filters.page) updateFilter("page", page);
    else void loadUsers();
  }

  return (
    <div className="space-y-6">
      {confirmDialog}
      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Badge variant="outline">{total} {total === 1 ? "user" : "users"}</Badge>
          <Button variant="outline" onClick={() => void loadUsers()} disabled={isLoading}>
            {isLoading ? "Refreshing…" : "Refresh"}
          </Button>
        </div>
        <p className="text-sm text-muted-foreground">
          People appear here after their first sign-in. The Invites tab shows who is invited and has not joined yet.
        </p>

        <div className="flex flex-wrap items-center gap-2 [&>input]:min-w-[14rem] [&>input]:flex-1">
          <Input
            type="search"
            aria-label="Search users"
            placeholder="Name, email or user id"
            value={searchInput}
            onChange={(event) => setSearchInput(event.target.value)}
          />
          <Select value={filters.role} onValueChange={(value) => updateFilter("role", value as UserTableFilters["role"])}>
            <SelectTrigger aria-label="Filter by role">
              <SelectValue placeholder="All roles" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All roles</SelectItem>
              <SelectItem value="user">Users</SelectItem>
              <SelectItem value="admin">Admins</SelectItem>
            </SelectContent>
          </Select>
          <Select value={filters.state} onValueChange={(value) => updateFilter("state", value as UserTableFilters["state"])}>
            <SelectTrigger aria-label="Filter by state">
              <SelectValue placeholder="All states" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All states</SelectItem>
              <SelectItem value="active">Active</SelectItem>
              <SelectItem value="suspended">Suspended</SelectItem>
            </SelectContent>
          </Select>
          <Select value={filters.sort} onValueChange={(value) => updateFilter("sort", value as AdminUserSort)}>
            <SelectTrigger aria-label="Sort by">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="created">First sign-in</SelectItem>
              <SelectItem value="lastSeen">Last seen</SelectItem>
              <SelectItem value="email">Email</SelectItem>
              <SelectItem value="inventory">Inventory size</SelectItem>
            </SelectContent>
          </Select>
          <Button
            variant="outline"
            aria-label={filters.dir === "asc" ? "Sorted ascending" : "Sorted descending"}
            onClick={() => updateFilter("dir", filters.dir === "asc" ? "desc" : "asc")}
          >
            {filters.dir === "asc" ? "↑ Asc" : "↓ Desc"}
          </Button>
        </div>

        {loadError && <p role="alert" className="text-sm text-destructive">{loadError}</p>}
        {deleteNotice && <p role="status" className="text-sm text-muted-foreground">{deleteNotice}</p>}

        <div className="rounded-md border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>User</TableHead>
                <TableHead>Email</TableHead>
                <TableHead>Role</TableHead>
                <TableHead>State</TableHead>
                <TableHead className="text-right">Sign-ins</TableHead>
                <TableHead className="text-right">Inventory</TableHead>
                <TableHead>Last seen</TableHead>
                <TableHead>First sign-in</TableHead>
                <TableHead className="sr-only">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {!isLoading && !loadError && users.length === 0 && (
                <TableRow>
                  <TableCell colSpan={9} className="text-center text-muted-foreground">
                    No users found.
                  </TableCell>
                </TableRow>
              )}
              {isLoading && users.length === 0 && (
                <TableRow>
                  <TableCell colSpan={9} className="text-center text-muted-foreground">
                    Loading users…
                  </TableCell>
                </TableRow>
              )}
              {users.map((user) => (
                <TableRow
                  key={user.userId}
                  className="cursor-pointer"
                  onClick={() => setSelectedUserId(user.userId)}
                >
                  <TableCell>
                    <div className="font-medium">{user.displayName ?? "No name yet"}</div>
                    <div className="text-xs text-muted-foreground">
                      #{user.userId}
                      {user.handle && user.handle !== user.email ? ` · ${user.handle}` : ""}
                    </div>
                  </TableCell>
                  <TableCell>{user.email ?? "No verified email"}</TableCell>
                  <TableCell>
                    <Badge variant="outline">{user.role}</Badge>
                  </TableCell>
                  <TableCell>
                    <StateBadge user={user} />
                  </TableCell>
                  <TableCell className="text-right tabular-nums" title={user.linkedExternalIds.join(", ") || undefined}>
                    {user.linkedExternalIds.length}
                  </TableCell>
                  <TableCell className="text-right">{user.inventoryCount}</TableCell>
                  <TableCell>{formatDateTime(user.lastSeenAt)}</TableCell>
                  <TableCell>{formatDateTime(user.createdAt)}</TableCell>
                  <TableCell className="text-right">
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={(event) => {
                        event.stopPropagation();
                        setSelectedUserId(user.userId);
                      }}
                    >
                      Manage
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>

        <div className="flex items-center justify-between gap-2 text-sm text-muted-foreground">
          <span>{describePageRange(filters.page, users.length, total)}</span>
          <div className="flex gap-2">
            <Button
              variant="outline"
              size="sm"
              disabled={filters.page === 0 || isLoading}
              onClick={() => updateFilter("page", filters.page - 1)}
            >
              Previous
            </Button>
            <Button
              variant="outline"
              size="sm"
              disabled={!hasNextPage || isLoading}
              onClick={() => updateFilter("page", filters.page + 1)}
            >
              Next
            </Button>
          </div>
        </div>
      </section>

      <section className="space-y-3 rounded-md border p-4">
        <div>
          <h3 className="font-medium">Merge duplicate accounts</h3>
          <p className="text-sm text-muted-foreground">
            Moves the collection, photos, looks, mani log, scans and sign-in of the first account to the second, then
            deletes the first. Its share links stop working. You see both names before anything happens.
          </p>
        </div>
        <div className="grid gap-2 md:grid-cols-3">
          <Input
            aria-label="User ID to delete"
            inputMode="numeric"
            placeholder="User ID to delete"
            value={sourceUserId}
            onChange={(event) => setSourceUserId(event.target.value)}
          />
          <Input
            aria-label="User ID to keep"
            inputMode="numeric"
            placeholder="User ID to keep"
            value={targetUserId}
            onChange={(event) => setTargetUserId(event.target.value)}
          />
          <Button variant="outline" onClick={() => void handleMerge()} disabled={mergePending}>
            {mergePending ? "Merging…" : "Merge…"}
          </Button>
        </div>

        {mergeError && <p role="alert" className="text-sm text-destructive">{mergeError}</p>}

        {lastMergeResult && (
          <div className="rounded-md border bg-muted/20 p-3 text-sm">
            <p className="font-medium">{lastMergeResult.message}</p>
            <p className="text-muted-foreground">
              Inventory moved: {lastMergeResult.mergedInventoryRows} (duplicates consolidated: {lastMergeResult.mergedInventoryDuplicateRows ?? 0})
              {" • "}Identities moved: {lastMergeResult.mergedIdentityRows}
              {" • "}Submissions moved: {lastMergeResult.mergedSubmissionRows}
              {" • "}Capture sessions moved: {lastMergeResult.mergedCaptureRows}
            </p>
          </div>
        )}
      </section>

      <UserDetailDialog
        key={selectedUserId ?? "closed"}
        userId={selectedUserId}
        currentUserId={currentUserId}
        onClose={() => setSelectedUserId(null)}
        onUpdated={() => void loadUsers()}
        onDeleted={handleDeleted}
      />
    </div>
  );
}
