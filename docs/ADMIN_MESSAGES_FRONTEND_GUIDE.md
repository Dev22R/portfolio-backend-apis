# Admin Messages Frontend Integration Guide

Practical reference for integrating the contact message management APIs (`read` / `delete`) and `messages_changed` push sync in the admin panel.

---

## 1. API Table

All endpoints are under `/api/v1/admin` and require admin cookie auth + CSRF header on state-changing requests.

| Action | Method & Path | ID(s) Location | Request Example | Success Response (`200`) | Errors (Status & `error.code`) |
| --- | --- | --- | --- | --- | --- |
| **List messages** | `GET /api/v1/admin/messages` | Query filters (`page`, `limit`, `status`, `search`, `from`, `to`) | `?page=1&limit=20&status=new` | `{ data: [...], pagination: { page, limit, total, totalPages }, meta: { unreadCount } }` | `400 VALIDATION_ERROR`, `401 UNAUTHORIZED` |
| **Mark one read** | `PATCH /api/v1/admin/messages/read?id=<id>` | Query param `id` (24-char hex ObjectId) | `?id=674a1f9c8b2e4d0012ab34cd` | `{ "success": true, "data": { "id": "674a...", "status": "read" } }` | `400 VALIDATION_ERROR`, `401`, `403 CSRF_VALIDATION_FAILED`, `404 MESSAGE_NOT_FOUND` |
| **Mark many read** | `PATCH /api/v1/admin/messages/read/bulk` | JSON body `{ ids: [...] }` (1–100, deduplicated) | `{"ids":["674a...","674b..."]}` | `{ "success": true, "data": { "requested": 2, "matched": 2, "modified": 1, "alreadyRead": 1, "notFound": [], "unreadCount": 3 } }` | `400 VALIDATION_ERROR`, `401`, `403 CSRF_VALIDATION_FAILED` |
| **Mark all read** | `PATCH /api/v1/admin/messages/read/all` | None | *(empty body)* | `{ "success": true, "data": { "modified": 3, "unreadCount": 0 } }` | `401`, `403 CSRF_VALIDATION_FAILED` |
| **Delete one** | `DELETE /api/v1/admin/messages?id=<id>` | Query param `id` (24-char hex ObjectId) | `?id=674a1f9c8b2e4d0012ab34cd` | `{ "success": true, "data": { "id": "674a...", "deleted": true } }` | `400 VALIDATION_ERROR`, `401`, `403 CSRF_VALIDATION_FAILED`, `404 MESSAGE_NOT_FOUND` |
| **Delete many** | `POST /api/v1/admin/messages/delete/bulk` | JSON body `{ ids: [...] }` (1–100, deduplicated) | `{"ids":["674a...","674b..."]}` | `{ "success": true, "data": { "requested": 2, "deleted": 2, "notFound": [], "unreadCount": 1 } }` | `400 VALIDATION_ERROR`, `401`, `403 CSRF_VALIDATION_FAILED` |
| **Delete all** | `DELETE /api/v1/admin/messages/all?confirm=DELETE_ALL` | Query param `confirm=DELETE_ALL` | `?confirm=DELETE_ALL` | `{ "success": true, "data": { "deleted": 4, "unreadCount": 0 } }` | `400 VALIDATION_ERROR`, `401`, `403 CSRF_VALIDATION_FAILED`, `429 RATE_LIMIT_EXCEEDED` |

> **Note on `unreadCount`**: `GET /admin/messages` returns `meta.unreadCount`; bulk/all endpoints return `data.unreadCount`. Single `read` and `delete` do not return `unreadCount` directly—update optimistically or refetch `GET /admin/messages`.

---

## 2. Common Rules

- **Base URL**: Read from your frontend env (e.g. `VITE_API_BASE_URL=http://localhost:4000` in dev, `https://api.yourdomain.com` in prod).
- **Cookie Auth**: Always send `credentials: 'include'` so `httpOnly` JWT cookies (`portfolio_access_token`) are attached.
- **CSRF Header**: Required on **all** `POST`, `PATCH`, `PUT`, and `DELETE` requests:
  ```http
  X-Requested-With: XMLHttpRequest
  ```
- **Content-Type**: Send `Content-Type: application/json` only when sending a JSON body (bulk endpoints). Do **not** send an empty string body with `application/json` on `read/all` or `delete/all`.
- **Standard Error Shape**:
  ```json
  {
    "success": false,
    "error": {
      "code": "VALIDATION_ERROR",
      "message": "Invalid message ID",
      "requestId": "req-uuid-or-header"
    }
  }
  ```
- **Rate Limits**:
  - Global default: `100` requests / `15 min` (`RATE_LIMIT_GLOBAL_MAX`).
  - Message read/delete (single & bulk) + `read/all`: `30` requests / `1 min`.
  - `DELETE /messages/all`: `10` requests / `1 min`.
- **Validation Limits**:
  - Bulk `ids`: min `1`, max `100` valid 24-char hex ObjectIds (server deduplicates automatically; unknown body fields rejected with `400`).
  - `delete/all`: requires exact query param `confirm=DELETE_ALL`.

---

## 3. Ready-to-Use API Functions (Plain JS)

```javascript
const API_BASE = import.meta.env.VITE_API_BASE_URL || 'http://localhost:4000';

async function adminRequest(path, { method = 'GET', body } = {}) {
  const headers = {};
  if (method !== 'GET') {
    headers['X-Requested-With'] = 'XMLHttpRequest';
  }
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }

  const res = await fetch(`${API_BASE}/api/v1/admin${path}`, {
    method,
    credentials: 'include',
    headers,
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });

  const payload = await res.json().catch(() => null);
  if (!res.ok) {
    const err = new Error(payload?.error?.message || `Request failed (${res.status})`);
    err.status = res.status;
    err.code = payload?.error?.code || 'REQUEST_ERROR';
    err.requestId = payload?.error?.requestId;
    throw err;
  }
  return payload.data ?? payload;
}

export const markRead = (id) =>
  adminRequest(`/messages/read?id=${encodeURIComponent(id)}`, { method: 'PATCH' });

export const markManyRead = (ids) =>
  adminRequest('/messages/read/bulk', { method: 'PATCH', body: { ids } });

export const markAllRead = () =>
  adminRequest('/messages/read/all', { method: 'PATCH' });

export const deleteOne = (id) =>
  adminRequest(`/messages?id=${encodeURIComponent(id)}`, { method: 'DELETE' });

export const deleteMany = (ids) =>
  adminRequest('/messages/delete/bulk', { method: 'POST', body: { ids } });

export const deleteAll = () =>
  adminRequest('/messages/all?confirm=DELETE_ALL', { method: 'DELETE' });
```

---

## 4. UI Behavior Recommendations

- **Message list**: Show a clear unread dot/bold title when `status !== 'read'`. Add a selection mode toggle with per-row checkboxes, a "Select all (page)" control, and a sticky mobile bottom action bar (`"{n} selected"`, **Mark read**, **Delete**).
- **Opening a message**: If `msg.status !== 'read'`, call `markRead(msg.id)` immediately with an optimistic cache update (`status = 'read'`, decrement `unreadCount`); roll back both on error and show a retry toast.
- **Confirmations**:
  - **Mark all read** / **Delete one** / **Delete selected**: Open a confirmation bottom sheet/dialog before calling the API.
  - **Delete all**: Require a strong confirmation step (e.g., user types `DELETE` in an input to enable the button), then call `deleteAll()`.
- **Post-action sync**:
  - Update the unread badge (nav + `document.title`, e.g., `unreadCount > 0 ? "(3) Admin" : "Admin"`) from `data.unreadCount` when present.
  - Invalidate React Query keys: `queryClient.invalidateQueries({ queryKey: ['admin', 'messages'] })`.
- **Partial bulk results**: If `data.notFound.length > 0`, show a neutral toast (e.g., `"Updated 4 messages; 1 was already removed"`).
- **Loading & error states**: Disable action buttons while pending, show inline spinner on the triggered button, and surface `error.message` with a **Retry** button on failure.

---

## 5. Push Notification Handling (`messages_changed`)

When any of the 6 actions modifies >= 1 message (and `PUSH_MESSAGE_ACTION_MODE` is not `off`), the backend sends **one** FCM data message to all active admin devices:

| `action` | `title` (visible mode only) | `body` (visible mode only) | `data` Fields |
| --- | --- | --- | --- |
| `read_one` | `Messages updated` | `1 message marked as read` | `type: "messages_changed"`, `action`, `count: "1"`, `unreadCount`, `tag: "messages-changed-read_one"`, `url` |
| `read_multiple` | `Messages updated` | `{count} messages marked as read` | `type: "messages_changed"`, `action`, `count`, `unreadCount`, `tag: "messages-changed-read_multiple"`, `url` |
| `read_all` | `Messages updated` | `All messages marked as read` | `type: "messages_changed"`, `action`, `count`, `unreadCount`, `tag: "messages-changed-read_all"`, `url` |
| `delete_one` | `Messages updated` | `1 message deleted` | `type: "messages_changed"`, `action`, `count: "1"`, `unreadCount`, `tag: "messages-changed-delete_one"`, `url` |
| `delete_multiple` | `Messages updated` | `{count} messages deleted` | `type: "messages_changed"`, `action`, `count`, `unreadCount`, `tag: "messages-changed-delete_multiple"`, `url` |
| `delete_all` | `Messages updated` | `All messages deleted` | `type: "messages_changed"`, `action`, `count`, `unreadCount: "0"`, `tag: "messages-changed-delete_all"`, `url` |

- **Service Worker (`onBackgroundMessage`)**:
  - If `payload.data?.type === 'messages_changed'`:
    - Show `self.registration.showNotification(data.title, { body: data.body, tag: data.tag, data: { url: data.url } })` **only** when `data.title` and `data.body` are present (i.e. `PUSH_MESSAGE_ACTION_MODE=visible`). In `silent` mode they are omitted—do not show a notification.
    - Broadcast to open admin tabs (or let tabs refetch on focus) so badges stay synced.
- **Foreground (`onMessage`)**:
  - In **all** modes (`visible` and `silent`), parse `Number(data.unreadCount)` to update the badge/tab title immediately and call `queryClient.invalidateQueries({ queryKey: ['admin', 'messages'] })`.
  - **Avoid duplicate toasts on the acting device**: Record `lastLocalMessageActionAt = Date.now()` right before calling any of the 6 APIs. In `onMessage`, if `Date.now() - lastLocalMessageActionAt < 5000`, still refetch/update the badge but skip showing a toast/notification.

---

## 6. Testing Checklist

1. **Quick API smoke test (`curl`)**:
   ```bash
   # 1) Mark single message read
   curl -i -X PATCH "http://localhost:4000/api/v1/admin/messages/read?id=<MESSAGE_ID>" \
     -b cookies.txt -H "X-Requested-With: XMLHttpRequest"

   # 2) Bulk delete (Danger zone)
   curl -i -X POST http://localhost:4000/api/v1/admin/messages/delete/bulk \
     -b cookies.txt -H "Content-Type: application/json" -H "X-Requested-With: XMLHttpRequest" \
     -d '{"ids":["<MESSAGE_ID>"]}'
   ```
2. **UI & Push checks**:
   - Open a `new` message -> UI marks it read immediately, `unreadCount` drops by 1, tab title updates, and no duplicate toast appears on the acting tab.
   - Select 2+ messages -> bulk **Mark read** and bulk **Delete** update list + `unreadCount`; partial `notFound` shows a friendly toast.
   - **Mark all read** when 0 unread -> succeeds (`modified: 0`) and sends no push.
   - **Delete all** -> blocked without typing confirmation; with confirmation, clears list and sets `unreadCount: 0`.
   - Open a second browser/device -> performing an action on Device A updates Device B's list and badge via `messages_changed` push.

---

## 7. Gotchas

- **Bulk delete uses `POST`**: `/messages/delete/bulk` is `POST`, not `DELETE`, because many proxies, CDNs, and HTTP clients strip or reject request bodies on `DELETE`.
- **Delete all is permanent**: `DELETE /messages/all?confirm=DELETE_ALL` hard-deletes all `ContactMessage` documents (related `EmailLog` rows are preserved with `relatedContactMessageId: null`).
- **Idempotent reads**: Marking an already-read message as read returns `200` (not an error) and triggers **no** push notification (`modified: 0`).
- **401 & Token Refresh**: If an action returns `401` (`UNAUTHORIZED` / `INVALID_TOKEN`), call `POST /api/v1/auth/refresh` (with `credentials: 'include'` and `X-Requested-With: XMLHttpRequest`) once, then retry the original request before redirecting to login.
- **Cold starts on free hosting**: Render/free-tier instances can take 20–50s on the first request after idle; use a generous request timeout and keep optimistic UI updates reversible.
