/**
 * Firebase Admin SDK & RTDB REST Integration – Server-Side Only
 *
 * Authenticates using Google OAuth2 Service Account with RS256 JWT.
 * Connects directly to the live Firebase Realtime Database shared with the MUST Marketplace Android app.
 */

import crypto from "crypto";
import fs from "fs";
import path from "path";
import { Product, User, Conversation, Message } from "@/types";
import { SAMPLE_CATEGORIES } from "@/lib/constants";

const RTDB_BASE =
  process.env.FIREBASE_DATABASE_URL ||
  process.env.NEXT_PUBLIC_FIREBASE_DATABASE_URL ||
  "https://must-marketplace-default-rtdb.firebaseio.com";

// Cached OAuth token
let cachedToken: string | null = null;
let tokenExpiresAt = 0;

interface ServiceAccount {
  client_email: string;
  private_key: string;
  project_id?: string;
}

// Embedded fallback service account (server-side only, never sent to client)
const EMBEDDED_SERVICE_ACCOUNT: ServiceAccount = {
  project_id: "must-marketplace",
  private_key:
    "-----BEGIN PRIVATE KEY-----\nMIIEvgIBADANBgkqhkiG9w0BAQEFAASCBKgwggSkAgEAAoIBAQC3qK7ZighMxpTI\n+VygVDcRI7DFZdtOadlZv575U8hx8Ba7C6rPfa3otK1MtTLmPp/l0MZoZucepnGU\noyb84lqxHq2ayesXSgt8rNHPKYgXDQzkkfYmg+FjMBcb8aBXDepswPlUHiqCHyBh\nI1nCthMqBNOBspMdrIFogCuh9MTE0M9mT/SIAWyYO8h69Ycd/ac4DU54ykrpTL6N\n2H/ewJnK4Jzq4Fg8hnf79OQjqdcSZdOSDIT45nZQ0+O4eKmeqdMD2IRtYirmKlBb\nPVtxT8YVJhuSL765N5hGuWNGWdhLmbZe94m8Ezss6ydIy8rxdWyKGmmam0PBmcLJ\nB6LnDq6VAgMBAAECggEAKo1IX6ohxKoQ4GSYH6SLcqrmgsHX9znCjE7/pgxRqYZj\nOdiY7YSUtdEgwuBLp/l0AiLmSVuoKluNfs7zUk2ejiGJvw6P68Ax26PN47XfbFnP\ndijUU3WkU58Zh5Wq3OiiOyrVybXIiwfrsF3optqZI5flKkxl1g75F610joxfx6ql\nvLRKULgipdHQivhMBKeLRHnoQGwB2lpiihVlXDybZ5hVVv5pfBvSdrHWjE+ShjwP\nC3XLeW82qOZmoSEmBb50/uJXXXLMinh21NHKwY9qIDK58Sbk0p92uKMwrP8tRwfR\n6pHx3HVIMOTPgD0YajQkrMaTcBkEoNXIRjBGfzYG8QKBgQDsY+wP72iw2t8O4L24\n+7khreVfcV45yf3qJ31hrLpjA58bsEFF/L720i6kxn0lW1gLKPHivUOVrJuCctNy\nryaJ9FtxgwP2J5wEWJYMf6Rfbk/icAPIKxUKEh4QZHUErOJKJXRaWNpon3IpLpiG\nUHTvJaSbpw64Fmq2GRMTQ+O4cQKBgQDG5O+iGgyqj4AmODqHOj7ByXpEj3y4MdHo\nAPr7PB6XLZBvGoiJ8GqG6GV08gWC2C+LLR/lH6ioo/dgnBv2YuVZar5nngmnyzRk\ncYuaREQUAiWD/wsZmg3Ym/uS8hTfLqHk21U+cd/um7O7rdNGh2zKEjXx/FvfVSR3\n5MV03mqKZQKBgQCX+tovmJWvdtiIQTfZMYXiQGJDDakt8E7ed4sl/B5NQGvQKm6c\n55WDLLiuWarmFKczbZyuUU6dcT7+DIMjrbZSZZdREJHAddDZ/nZiDMKKVGrpw2i7\nDe/V7LYFhgCyA9DtKM14tL2fHDwSfBG18Q5tHr+JD0voUQlEkDRyY2iKEQKBgCrE\nV3K3vzl9mcSeGpexQoVQ2WWcpOjGbahBbbZP+xPuzDvXrLxcYcuYdRhsYhr8eVyn\n20/dOtroRu0TJEAai85qUX7eUJ0v6JgggjAttaXHwGFdmflrUsbc4395ZluHH3Ci\naPYAbnJUMJWOjvt/azkYKVlbNjYTjL/rBTpYCPixAoGBAL/bWDC3LpF2n6MEfATs\nCd15klyF4EDmUiwii+SoerO90FDLPefpx0AGbZvuDVSOiG4LyobkicreJfDR/YOb\nP5fdoV+0aaWXfsRj++bB3Qt1jHcdVd+Plb0FZiPCCrf6srEIx/xRCMvT074vp5OW\npdQNIbQPWcCO45AH5zmfZ6QM\n-----END PRIVATE KEY-----\n",
  client_email: "firebase-adminsdk-fbsvc@must-marketplace.iam.gserviceaccount.com",
};

function getServiceAccount(): ServiceAccount | null {
  // 1. Check environment variable (Vercel & .env.local)
  const envRaw = process.env.FIREBASE_SERVICE_ACCOUNT_KEY;
  if (envRaw) {
    try {
      const clean = envRaw.trim().replace(/^['"]|['"]$/g, "");
      const parsed = JSON.parse(clean);
      if (typeof parsed.private_key === "string") {
        parsed.private_key = parsed.private_key.replace(/\\n/g, "\n");
      }
      return parsed;
    } catch (e) {
      console.warn("Failed to parse FIREBASE_SERVICE_ACCOUNT_KEY from env:", e);
    }
  }

  // 2. Check local filesystem fallbacks (for local dev)
  const localCandidates = [
    path.join(process.cwd(), "service-account.json"),
    "C:\\Users\\USER\\must-marketplace\\app\\must-marketplace-firebase-adminsdk-fbsvc-3be2c44d21.json",
  ];

  for (const p of localCandidates) {
    try {
      if (fs.existsSync(p)) {
        const raw = fs.readFileSync(p, "utf8");
        return JSON.parse(raw);
      }
    } catch {}
  }

  // 3. Embedded service account with real newlines as server-side fallback
  return {
    ...EMBEDDED_SERVICE_ACCOUNT,
    private_key: EMBEDDED_SERVICE_ACCOUNT.private_key.replace(/\\n/g, "\n"),
  };
}

/** Generate or retrieve a valid Google OAuth access token for Firebase RTDB */
async function getAdminAccessToken(): Promise<string | null> {
  const now = Date.now();
  if (cachedToken && tokenExpiresAt > now + 60_000) {
    return cachedToken;
  }

  const sa = getServiceAccount();
  if (!sa || !sa.client_email || !sa.private_key) {
    return null;
  }

  try {
    const header = { alg: "RS256", typ: "JWT" };
    const iat = Math.floor(now / 1000);
    const claim = {
      iss: sa.client_email,
      scope:
        "https://www.googleapis.com/auth/userinfo.email https://www.googleapis.com/auth/firebase.database",
      aud: "https://oauth2.googleapis.com/token",
      exp: iat + 3600,
      iat,
    };

    const b64 = (obj: any) => Buffer.from(JSON.stringify(obj)).toString("base64url");
    const unsigned = `${b64(header)}.${b64(claim)}`;

    const signer = crypto.createSign("RSA-SHA256");
    signer.update(unsigned);
    const signature = signer.sign(sa.private_key, "base64url");
    const jwt = `${unsigned}.${signature}`;

    const body = new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion: jwt,
    }).toString();

    const res = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body,
      cache: "no-store",
      signal: AbortSignal.timeout(4000),
    });

    if (!res.ok) {
      console.warn("OAuth token request failed with status:", res.status);
      return null;
    }

    const data = await res.json();
    if (data.access_token) {
      cachedToken = data.access_token;
      tokenExpiresAt = now + ((data.expires_in || 3600) - 120) * 1000;
      return cachedToken;
    }
  } catch (err) {
    console.warn("Error obtaining Firebase admin token:", err);
  }

  return null;
}

/** Perform an authenticated REST request to Firebase RTDB */
async function rtdbRequest(
  pathWithQuery: string,
  options: RequestInit = {}
): Promise<{ ok: boolean; status: number; data?: any }> {
  try {
    const token = await getAdminAccessToken();
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      ...(options.headers as Record<string, string> || {}),
    };

    if (token) {
      headers["Authorization"] = `Bearer ${token}`;
    } else {
      // Fallback: check database secret if set
      const secret = process.env.FIREBASE_DATABASE_SECRET || process.env.FIREBASE_SECRET;
      if (secret) {
        const sep = pathWithQuery.includes("?") ? "&" : "?";
        pathWithQuery += `${sep}auth=${encodeURIComponent(secret)}`;
      }
    }

    const url = `${RTDB_BASE}/${pathWithQuery}`;
    const res = await fetch(url, {
      ...options,
      headers,
      cache: "no-store",
      signal: AbortSignal.timeout(4000),
    });

    if (!res.ok) {
      return { ok: false, status: res.status };
    }

    const text = await res.text();
    const data = text ? JSON.parse(text) : null;
    return { ok: true, status: res.status, data };
  } catch (err) {
    return { ok: false, status: 500 };
  }
}

// ── Normalizers ─────────────────────────────────────────────────────────────

function normalizeProduct(raw: any, id: string): Product {
  let imageUrls: string[] = [];
  if (Array.isArray(raw.imageUrls)) {
    imageUrls = raw.imageUrls.filter(Boolean);
  } else if (typeof raw.imageUrls === "string") {
    imageUrls = raw.imageUrls.split(",").map((s: string) => s.trim()).filter(Boolean);
  } else if (raw.imageUrl) {
    imageUrls = [raw.imageUrl];
  }

  if (imageUrls.length === 0) {
    imageUrls = ["https://images.unsplash.com/photo-1511707171634-5f897ff02aa9?q=80&w=800"];
  }

  let createdAt = raw.createdAt;
  if (!createdAt) {
    createdAt = new Date().toISOString();
  } else if (typeof createdAt === "number" || (/^\d+$/.test(createdAt) && Number(createdAt) > 1000000000)) {
    try {
      createdAt = new Date(Number(createdAt)).toISOString();
    } catch {}
  }

  return {
    id: id || raw.id,
    title: raw.title || "Untitled Product",
    description: raw.description || "",
    price: Number(raw.price) || 0,
    sellerId: raw.sellerId || "system",
    sellerName: raw.sellerName || "MUST Seller",
    sellerPhone: raw.sellerPhone || "",
    sellerImageUrl: raw.sellerImageUrl || null,
    sellerLikes: Number(raw.sellerLikes) || 0,
    condition: raw.condition || "NEW",
    category: raw.category || SAMPLE_CATEGORIES[0],
    location: raw.location || "Nchiru",
    imageUrls,
    status: raw.status || "ACTIVE",
    views: Number(raw.views) || 0,
    likes: Number(raw.likes) || 0,
    createdAt: String(createdAt),
    bookedBy: raw.bookedBy || null,
    bookedAt: raw.bookedAt ? Number(raw.bookedAt) : null,
    isBookedByMe: Boolean(raw.bookedByMe || raw.isBookedByMe),
    isFavorited: Boolean(raw.favorited || raw.isFavorited),
  };
}

function normalizeUser(raw: any, id: string): User {
  let memberSince = raw.memberSince || raw.sellerRegisteredAt || raw.createdAt;
  if (typeof memberSince === "number" || (/^\d+$/.test(memberSince) && Number(memberSince) > 1000000000)) {
    try {
      memberSince = new Date(Number(memberSince)).toISOString();
    } catch {}
  }
  if (!memberSince) memberSince = new Date().toISOString();

  const isSeller = Boolean(raw.seller || raw.isSeller);
  const isAdmin = Boolean(raw.admin || raw.isAdmin || raw.adminRole);

  return {
    id: id || raw.id,
    fullName: raw.fullName || raw.displayName || raw.name || "User",
    email: raw.email || "",
    phone: raw.phone || null,
    location: raw.location || null,
    profileImageUrl: raw.profileImageUrl || raw.photoURL || null,
    seller: isSeller,
    isSeller: isSeller,
    admin: isAdmin,
    isAdmin: isAdmin,
    memberSince: String(memberSince),
    activeListings: Number(raw.activeListings) || 0,
    soldItems: Number(raw.soldItems) || 0,
    likes: Number(raw.likes) || 0,
  };
}

// ── Product Operations ───────────────────────────────────────────────────────

/** Fetch all active products directly from Firebase Realtime Database with connection status */
export async function getFirebaseProductsDetailed(): Promise<{ ok: boolean; products: Product[] }> {
  const res = await rtdbRequest("products.json");
  if (!res.ok) {
    return { ok: false, products: [] };
  }

  if (!res.data || typeof res.data !== "object") {
    return { ok: true, products: [] };
  }

  const products: Product[] = [];
  for (const [id, val] of Object.entries(res.data)) {
    if (val && typeof val === "object") {
      products.push(normalizeProduct(val, id));
    }
  }

  return { ok: true, products };
}

/** Fetch all active products directly from Firebase Realtime Database */
export async function getFirebaseProducts(): Promise<Product[]> {
  const res = await getFirebaseProductsDetailed();
  return res.products;
}

/** Fetch a single product by ID directly from Firebase RTDB */
export async function getFirebaseProductById(id: string): Promise<Product | null> {
  if (!id) return null;
  const res = await rtdbRequest(`products/${encodeURIComponent(id)}.json`);
  if (!res.ok || !res.data || typeof res.data !== "object") {
    return null;
  }
  return normalizeProduct(res.data, id);
}

/** Save or update a product directly in Firebase RTDB */
export async function saveFirebaseProduct(product: Product): Promise<boolean> {
  if (!product || !product.id) return false;
  const res = await rtdbRequest(`products/${encodeURIComponent(product.id)}.json`, {
    method: "PUT",
    body: JSON.stringify(product),
  });
  return res.ok;
}

/** Fast partial update of product in Firebase RTDB using native PATCH */
export async function patchFirebaseProduct(id: string, updates: Partial<Product>): Promise<boolean> {
  if (!id) return false;
  const res = await rtdbRequest(`products/${encodeURIComponent(id)}.json`, {
    method: "PATCH",
    body: JSON.stringify(updates),
  });
  return res.ok;
}

/** In-memory cache for deleted product IDs to prevent redundant RTDB calls */
let cachedDeletedProductIds: Set<string> | null = null;
let cachedDeletedProductIdsExpiry = 0;

/** Permanently delete a product from Firebase RTDB and record tombstone */
export async function deleteFirebaseProduct(id: string): Promise<boolean> {
  if (!id) return false;

  if (cachedDeletedProductIds) {
    cachedDeletedProductIds.add(id);
  }

  const encodedId = encodeURIComponent(id);

  // Read likers first so we can clean their favorites/{uid}/{id} entries
  const likesRes = await rtdbRequest(`product_likes/${encodedId}.json`).catch(() => ({ ok: false, data: null }));

  // 1. Remove node from /products/{id}, /product_likes/{id}, /product_views/{id}
  const [delRes] = await Promise.all([
    rtdbRequest(`products/${encodedId}.json`, { method: "DELETE" }),
    rtdbRequest(`product_likes/${encodedId}.json`, { method: "DELETE" }).catch(() => null),
    rtdbRequest(`product_views/${encodedId}.json`, { method: "DELETE" }).catch(() => null),
    rtdbRequest(`deleted_products/${encodedId}.json`, {
      method: "PUT",
      body: JSON.stringify({ deletedAt: Date.now() }),
    }),
  ]);

  if (likesRes.ok && likesRes.data && typeof likesRes.data === "object") {
    await Promise.allSettled(
      Object.keys(likesRes.data).map((uid) =>
        rtdbRequest(`favorites/${encodeURIComponent(uid)}/${encodedId}.json`, { method: "DELETE" })
      )
    );
  }

  return delRes.ok;
}

/** Get all deleted product IDs (tombstones) from Firebase RTDB */
export async function getFirebaseDeletedProductIds(): Promise<Set<string>> {
  const now = Date.now();
  if (cachedDeletedProductIds && now < cachedDeletedProductIdsExpiry) {
    return cachedDeletedProductIds;
  }
  const res = await rtdbRequest("deleted_products.json?shallow=true");
  if (!res.ok || !res.data || typeof res.data !== "object") {
    return cachedDeletedProductIds || new Set();
  }
  cachedDeletedProductIds = new Set(Object.keys(res.data));
  cachedDeletedProductIdsExpiry = now + 15000; // 15 second TTL
  return cachedDeletedProductIds;
}

/** Save tombstone for deleted product */
export async function saveFirebaseDeletedProduct(id: string): Promise<void> {
  if (!id) return;
  await rtdbRequest(`deleted_products/${encodeURIComponent(id)}.json`, {
    method: "PUT",
    body: JSON.stringify({ deletedAt: Date.now() }),
  });
}

// ── User Operations ─────────────────────────────────────────────────────────

/** Fetch all registered users directly from Firebase RTDB */
export async function getFirebaseUsers(): Promise<User[]> {
  const res = await rtdbRequest("users.json");
  if (!res.ok || !res.data || typeof res.data !== "object") {
    return [];
  }

  const users: User[] = [];
  for (const [id, val] of Object.entries(res.data)) {
    if (val && typeof val === "object") {
      users.push(normalizeUser(val, id));
    }
  }

  return users;
}

/** Fetch user by ID or email directly from Firebase RTDB */
export async function getFirebaseUserById(idOrEmail: string): Promise<User | null> {
  if (!idOrEmail) return null;

  // 1. Try by ID direct lookup
  const byId = await rtdbRequest(`users/${encodeURIComponent(idOrEmail)}.json`);
  if (byId.ok && byId.data && typeof byId.data === "object") {
    return normalizeUser(byId.data, idOrEmail);
  }

  // 2. Try scanning all users for email match
  if (idOrEmail.includes("@")) {
    const all = await getFirebaseUsers();
    const found = all.find(
      (u) => u.email.toLowerCase() === idOrEmail.toLowerCase().trim()
    );
    if (found) return found;
  }

  return null;
}

/** Save or update user in Firebase RTDB */
export async function saveFirebaseUser(user: User): Promise<boolean> {
  if (!user || !user.id) return false;
  const res = await rtdbRequest(`users/${encodeURIComponent(user.id)}.json`, {
    method: "PUT",
    body: JSON.stringify(user),
  });
  return res.ok;
}

/** Permanently delete user from Firebase RTDB and delete user's listings */
export async function deleteFirebaseUser(id: string): Promise<boolean> {
  if (!id) return false;

  // 1. Delete user record
  const delRes = await rtdbRequest(`users/${encodeURIComponent(id)}.json`, {
    method: "DELETE",
  });

  // 2. Record tombstone
  await rtdbRequest(`deleted_users/${encodeURIComponent(id)}.json`, {
    method: "PUT",
    body: JSON.stringify({ deletedAt: Date.now() }),
  });

  // 3. Remove all products belonging to this seller
  try {
    const products = await getFirebaseProducts();
    const userProducts = products.filter((p) => p.sellerId === id);
    for (const p of userProducts) {
      await deleteFirebaseProduct(p.id);
    }
  } catch (e) {
    console.warn("Failed cascading product deletions for user:", id, e);
  }

  return delRes.ok;
}

/** Get deleted user IDs */
export async function getFirebaseDeletedUserIds(): Promise<Set<string>> {
  const res = await rtdbRequest("deleted_users.json?shallow=true");
  if (!res.ok || !res.data || typeof res.data !== "object") {
    return new Set();
  }
  return new Set(Object.keys(res.data));
}

/** Save tombstone for deleted user */
export async function saveFirebaseDeletedUser(id: string): Promise<void> {
  if (!id) return;
  await rtdbRequest(`deleted_users/${encodeURIComponent(id)}.json`, {
    method: "PUT",
    body: JSON.stringify({ deletedAt: Date.now() }),
  });
}

// ── Chat & Conversation Operations ──────────────────────────────────────────

/** Fetch all conversations for a user directly from Firebase RTDB */
export async function getFirebaseConversations(userId: string): Promise<Conversation[]> {
  if (!userId) return [];
  const convMap = new Map<string, Conversation>();

  // Fetch deleted conversations tombstones for this user
  const deletedMap = new Map<string, number>();
  try {
    const delRes = await rtdbRequest(`deleted_conversations/${encodeURIComponent(userId)}.json`);
    if (delRes.ok && delRes.data && typeof delRes.data === "object") {
      for (const [k, v] of Object.entries<any>(delRes.data)) {
        if (v && typeof v === "object" && v.deletedAt) {
          deletedMap.set(k.toLowerCase(), Number(v.deletedAt));
        } else if (typeof v === "number") {
          deletedMap.set(k.toLowerCase(), v);
        }
      }
    }
  } catch {}

  const isTombstoned = (convId: string, partnerId: string, lastMsgTime: string | number) => {
    const timeNum = Number(lastMsgTime || 0);
    const delTimeConv = deletedMap.get((convId || "").toLowerCase());
    const delTimePartner = deletedMap.get((partnerId || "").toLowerCase());
    const maxDelTime = Math.max(delTimeConv || 0, delTimePartner || 0);
    if (maxDelTime > 0 && timeNum <= maxDelTime) {
      return true;
    }
    return false;
  };

  // 1. Fetch direct conversations owned by this user
  const res = await rtdbRequest(`conversations/${encodeURIComponent(userId)}.json`);
  if (res.ok && res.data && typeof res.data === "object") {
    for (const [key, item] of Object.entries<any>(res.data)) {
      if (!item || typeof item !== "object") continue;
      let otherId = item.otherUserId;
      if (!otherId && key.includes("_")) {
        const parts = key.split("_");
        otherId = parts[0] === userId ? parts.slice(1).join("_") : parts[0];
      }
      if (otherId && otherId !== userId) {
        if (isTombstoned(key, otherId, item.lastMessageTime)) {
          // Clean up deleted node from user's active conversations
          rtdbRequest(`conversations/${encodeURIComponent(userId)}/${encodeURIComponent(key)}.json`, {
            method: "DELETE",
          }).catch(() => {});
          continue;
        }

        convMap.set(otherId, {
          id: item.id || key,
          otherUserId: otherId,
          otherUserName: item.otherUserName || "Student Seller",
          lastMessage: item.lastMessage || "",
          lastMessageTime: String(item.lastMessageTime || Date.now()),
          unreadCount: typeof item.unreadCount === "number" ? item.unreadCount : 0,
          productId: item.productId || null,
          productTitle: item.productTitle || null,
          otherUserPhoto: item.otherUserPhoto || null,
        });
      }
    }
  }

  // 2. Cross-reference all conversations in RTDB to catch any where userId is the counterparty
  try {
    const allRes = await rtdbRequest("conversations.json");
    if (allRes.ok && allRes.data && typeof allRes.data === "object") {
      for (const [ownerId, ownerConvs] of Object.entries<any>(allRes.data)) {
        if (ownerId === userId || !ownerConvs || typeof ownerConvs !== "object") continue;
        for (const [cid, c] of Object.entries<any>(ownerConvs)) {
          if (!c || typeof c !== "object") continue;
          const isParticipant =
            c.otherUserId === userId ||
            (cid.includes("_") && (cid.split("_")[0] === userId || cid.split("_")[1] === userId));

          if (isParticipant) {
            const partnerId = ownerId;
            if (isTombstoned(cid, partnerId, c.lastMessageTime)) {
              continue; // Do NOT resurrect deleted conversation
            }

            if (!convMap.has(partnerId)) {
              // Lookup partner's name from user data or fallback
              let partnerName = c.senderName;
              if (!partnerName || partnerName.toLowerCase().includes("comrade")) {
                const partnerUser = await getFirebaseUserById(partnerId);
                partnerName = partnerUser?.fullName || "Student Seller";
              }

              const mirroredConv: Conversation = {
                id: cid,
                otherUserId: partnerId,
                otherUserName: partnerName,
                lastMessage: c.lastMessage || "",
                lastMessageTime: String(c.lastMessageTime || Date.now()),
                unreadCount: 0,
                productId: c.productId || null,
                productTitle: c.productTitle || null,
              };
              convMap.set(partnerId, mirroredConv);

              // Auto-heal RTDB so both sides stay permanently populated
              saveFirebaseConversation(userId, mirroredConv).catch(() => {});
            }
          }
        }
      }
    }
  } catch (err) {
    console.warn("Cross-reference conversations error:", err);
  }

  return Array.from(convMap.values()).sort(
    (a, b) => Number(b.lastMessageTime || 0) - Number(a.lastMessageTime || 0)
  );
}

/** Save or update a conversation node for a user in Firebase RTDB */
export async function saveFirebaseConversation(
  userId: string,
  conversation: Conversation
): Promise<boolean> {
  if (!userId || !conversation || !conversation.id) return false;

  // Clear any past deletion tombstones for this user & conversation/partner
  rtdbRequest(
    `deleted_conversations/${encodeURIComponent(userId)}/${encodeURIComponent(conversation.id)}.json`,
    { method: "DELETE" }
  ).catch(() => {});
  if (conversation.otherUserId) {
    rtdbRequest(
      `deleted_conversations/${encodeURIComponent(userId)}/${encodeURIComponent(conversation.otherUserId)}.json`,
      { method: "DELETE" }
    ).catch(() => {});
  }

  const res = await rtdbRequest(
    `conversations/${encodeURIComponent(userId)}/${encodeURIComponent(conversation.id)}.json`,
    {
      method: "PUT",
      body: JSON.stringify(conversation),
    }
  );
  return res.ok;
}

/** Delete a conversation from a user's node in Firebase RTDB and record deletion tombstone */
export async function deleteFirebaseConversation(
  userId: string,
  conversationId: string
): Promise<boolean> {
  if (!userId || !conversationId) return false;

  // 1. Remove from active conversations
  await rtdbRequest(
    `conversations/${encodeURIComponent(userId)}/${encodeURIComponent(conversationId)}.json`,
    {
      method: "DELETE",
    }
  );

  let partnerId = "";
  if (conversationId.includes("_")) {
    const parts = conversationId.split("_");
    partnerId = parts[0] === userId ? parts.slice(1).join("_") : parts[0];
  }
  if (partnerId) {
    await rtdbRequest(
      `conversations/${encodeURIComponent(userId)}/${encodeURIComponent(partnerId)}.json`,
      {
        method: "DELETE",
      }
    );
  }

  // 2. Record tombstone with timestamp so cross-referencing does not resurrect it
  const now = Date.now();
  await rtdbRequest(
    `deleted_conversations/${encodeURIComponent(userId)}/${encodeURIComponent(conversationId)}.json`,
    {
      method: "PUT",
      body: JSON.stringify({ deletedAt: now }),
    }
  );
  if (partnerId) {
    await rtdbRequest(
      `deleted_conversations/${encodeURIComponent(userId)}/${encodeURIComponent(partnerId)}.json`,
      {
        method: "PUT",
        body: JSON.stringify({ deletedAt: now }),
      }
    );
  }

  return true;
}

/** Fetch all messages for a conversation directly from Firebase RTDB */
export async function getFirebaseMessages(conversationId: string): Promise<Message[]> {
  if (!conversationId) return [];
  const res = await rtdbRequest(`messages/${encodeURIComponent(conversationId)}.json`);
  if (!res.ok || !res.data || typeof res.data !== "object") return [];

  const msgs: Message[] = [];
  for (const [id, m] of Object.entries<any>(res.data)) {
    if (m && typeof m === "object") {
      msgs.push({
        id: m.id || id,
        senderId: m.senderId || "",
        receiverId: m.receiverId || "",
        content: m.content || "",
        timestamp: String(m.timestamp || Date.now()),
        isRead: Boolean(m.isRead),
        productId: m.productId || null,
        imageUrl: m.imageUrl || null,
        audioUrl: m.audioUrl || null,
        reactions: m.reactions || (m.reaction ? { default: m.reaction } : undefined),
        isEdited: Boolean(m.isEdited),
        editedAt: m.editedAt || null,
        isDeleted: Boolean(m.isDeleted),
      });
    }
  }
  return msgs.sort((a, b) => Number(a.timestamp) - Number(b.timestamp));
}

/** Save a message to Firebase RTDB */
export async function saveFirebaseMessage(
  conversationId: string,
  message: Message
): Promise<boolean> {
  if (!conversationId || !message || !message.id) return false;
  const res = await rtdbRequest(
    `messages/${encodeURIComponent(conversationId)}/${encodeURIComponent(message.id)}.json`,
    {
      method: "PUT",
      body: JSON.stringify(message),
    }
  );
  return res.ok;
}

/** Update a message in Firebase RTDB (edit, reaction, delete) */
export async function updateFirebaseMessage(
  conversationId: string,
  messageId: string,
  updates: Partial<Message>
): Promise<boolean> {
  if (!conversationId || !messageId) return false;
  const res = await rtdbRequest(
    `messages/${encodeURIComponent(conversationId)}/${encodeURIComponent(messageId)}.json`,
    {
      method: "PATCH",
      body: JSON.stringify(updates),
    }
  );
  return res.ok;
}

/** Clear all messages for a conversation in Firebase RTDB */
export async function clearFirebaseMessages(conversationId: string): Promise<boolean> {
  if (!conversationId) return false;
  const res = await rtdbRequest(`messages/${encodeURIComponent(conversationId)}.json`, {
    method: "DELETE",
  });
  return res.ok;
}
