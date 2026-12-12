"use client";

import { useEffect, useState } from "react";
import { signOut } from "@/lib/auth/client";

function generateApiKey(): string {
  return `gg_live_${crypto.randomBytes(24).toString("hex")}`;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
declare const crypto: any;

interface Policy {
  id: number;
  apiKey: string;
  protectedPaths: string[];
  blockSecrets: boolean;
  requireApprovalOnMain: boolean;
  telegramChatId: string | null;
}

export default function Dashboard() {
  const [user, setUser] = useState<{ id: string; email: string; name: string | null; image: string | null } | null>(null);
  const [policy, setPolicy] = useState<Policy | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ type: "success" | "error"; text: string } | null>(null);

  useEffect(() => {
    loadData();
  }, []);

  async function loadData() {
    try {
      const [userRes, policyRes] = await Promise.all([
        fetch("/api/user", { credentials: "include" }),
        fetch("/api/policy", { credentials: "include" }),
      ]);

      if (userRes.ok) {
        const userData = await userRes.json();
        setUser(userData);
      }

      if (policyRes.ok) {
        const policyData = await policyRes.json();
        setPolicy(policyData);
      }
    } catch (err) {
      console.error("Failed to load dashboard data:", err);
    } finally {
      setLoading(false);
    }
  }

  async function savePolicy() {
    if (!policy) return;
    setSaving(true);
    setMessage(null);

    try {
      const res = await fetch("/api/policy", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          protectedPaths: policy.protectedPaths,
          blockSecrets: policy.blockSecrets,
          requireApprovalOnMain: policy.requireApprovalOnMain,
          telegramChatId: policy.telegramChatId || undefined,
        }),
      });

      if (res.ok) {
        setMessage({ type: "success", text: "Policy saved successfully." });
      } else {
        const err = await res.json();
        setMessage({ type: "error", text: err.error || "Failed to save policy." });
      }
    } catch (err) {
      setMessage({ type: "error", text: "Failed to save policy." });
    } finally {
      setSaving(false);
    }
  }

  function copyApiKey() {
    if (!policy) return;
    navigator.clipboard.writeText(policy.apiKey);
    setMessage({ type: "success", text: "API key copied to clipboard!" });
    setTimeout(() => setMessage(null), 2000);
  }

  function toggleProtectedPath(path: string) {
    if (!policy) return;
    const idx = policy.protectedPaths.indexOf(path);
    const newPaths = idx >= 0 ? policy.protectedPaths.filter((_, i) => i !== idx) : [...policy.protectedPaths, path];
    setPolicy({ ...policy, protectedPaths: newPaths });
  }

  function addProtectedPath(input: string) {
    const path = input.trim();
    if (!path || !policy) return;
    if (policy.protectedPaths.includes(path)) return;
    setPolicy({ ...policy, protectedPaths: [...policy.protectedPaths, path] });
  }

  if (loading) {
    return (
      <div className="flex h-screen items-center justify-center">
        <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary"></div>
      </div>
    );
  }

  if (!user || !policy) {
    return (
      <div className="flex h-screen items-center justify-center text-center">
        <div>
          <h2 className="text-xl font-semibold text-gray-900">Not authenticated</h2>
          <p className="mt-2 text-gray-600">Please sign in to access the dashboard.</p>
          <a href="/api/auth/sign-in/github" className="mt-4 inline-block px-4 py-2 bg-blue-600 text-white rounded hover:bg-blue-700">
            Sign in with GitHub
          </a>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-gray-50">
      <nav className="bg-white border-b">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="flex justify-between h-16 items-center">
            <div className="flex items-center gap-2">
              <div className="w-8 h-8 rounded-full bg-blue-100 flex items-center justify-center text-blue-600 font-bold">
                GG
              </div>
              <span className="font-bold text-xl text-gray-900">GitGuard</span>
            </div>
            <div className="flex items-center gap-4">
              <span className="text-sm text-gray-600">{user.email}</span>
              <button
                onClick={() => signOut()}
                className="px-4 py-2 text-sm text-gray-600 hover:bg-gray-100 rounded"
              >
                Sign out
              </button>
            </div>
          </div>
        </div>
      </nav>

      <div className="max-w-7xl mx-auto py-8 px-4 sm:px-6 lg:px-8">
        <h1 className="text-2xl font-bold text-gray-900 mb-8">Dashboard</h1>

        {message && (
          <div
            className={`p-4 rounded mb-6 ${
              message.type === "success"
                ? "bg-green-50 border border-green-200 text-green-800"
                : "bg-red-50 border border-red-200 text-red-800"
            }`}
          >
            {message.text}
          </div>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-8">
          {/* API Key Card */}
          <div className="bg-white p-6 rounded-xl shadow-sm border">
            <h2 className="font-semibold text-gray-900 mb-4">API Key</h2>
            <p className="text-sm text-gray-600 mb-4">
              Use this key in the <code className="font-mono text-xs bg-gray-100 px-1">Authorization: Bearer &lt;key&gt;</code> header when calling <code className="font-mono text-xs bg-gray-100 px-1">POST /api/v1/guard/push</code>.
            </p>
            <div className="flex gap-2">
              <input
                type="text"
                value={policy.apiKey}
                readOnly
                className="flex-1 px-4 py-2 bg-gray-50 border border-gray-200 rounded font-mono text-sm text-gray-900"
              />
              <button
                onClick={copyApiKey}
                className="px-4 py-2 bg-blue-600 text-white rounded hover:bg-blue-700"
              >
                Copy
              </button>
            </div>
          </div>

          {/* Policy Card */}
          <div className="bg-white p-6 rounded-xl shadow-sm border">
            <h2 className="font-semibold text-gray-900 mb-6">Security Rules</h2>

            <div className="space-y-4">
              {/* Block Secrets */}
              <div className="flex items-center justify-between p-3 bg-gray-50 rounded border">
                <div>
                  <h3 className="font-medium text-gray-900">Block Secrets</h3>
                  <p className="text-sm text-gray-600">
                    Automatically block pushes containing leaked API keys, tokens, and private keys.
                  </p>
                </div>
                <label className="relative inline-flex items-center cursor-pointer">
                  <input
                    type="checkbox"
                    checked={policy.blockSecrets}
                    onChange={(e) =>
                      setPolicy({ ...policy, blockSecrets: e.target.checked })
                    }
                    className="sr-only peer"
                  />
                  <div className="w-11 h-6 bg-gray-200 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-gray-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-blue-600"></div>
                </label>
              </div>

              {/* Require Approval on Main */}
              <div className="flex items-center justify-between p-3 bg-gray-50 rounded border">
                <div>
                  <h3 className="font-medium text-gray-900">Require Approval on Main</h3>
                  <p className="text-sm text-gray-600">
                    Pushes to <code className="font-mono text-xs bg-gray-100 px-1">main</code> or <code className="font-mono text-xs bg-gray-100 px-1">master</code> require human approval.
                  </p>
                </div>
                <label className="relative inline-flex items-center cursor-pointer">
                  <input
                    type="checkbox"
                    checked={policy.requireApprovalOnMain}
                    onChange={(e) =>
                      setPolicy({ ...policy, requireApprovalOnMain: e.target.checked })
                    }
                    className="sr-only peer"
                  />
                  <div className="w-11 h-6 bg-gray-200 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-gray-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-blue-600"></div>
                </label>
              </div>

              {/* Protected Paths */}
              <div>
                <h3 className="font-medium text-gray-900 mb-2">Protected Paths</h3>
                <p className="text-sm text-gray-600 mb-3">
                  Pushes to these folders require human approval.
                </p>
                <div className="flex flex-wrap gap-2 mb-3">
                  {policy.protectedPaths.map((path, idx) => (
                    <span
                      key={idx}
                      onClick={() => toggleProtectedPath(path)}
                      className="px-3 py-1 bg-blue-100 text-blue-800 text-xs rounded hover:bg-blue-200 cursor-pointer"
                    >
                      {path} ✕
                    </span>
                  ))}
                </div>
                <div className="flex gap-2">
                  <input
                    type="text"
                    placeholder="e.g. payments/"
                    className="flex-1 px-3 py-2 border border-gray-200 rounded text-sm"
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        addProtectedPath((e.target as HTMLInputElement).value);
                        (e.target as HTMLInputElement).value = "";
                      }
                    }}
                  />
                  <button
                    onClick={() => {
                      const input = document.querySelector(
                        'input[placeholder="e.g. payments/"]'
                      ) as HTMLInputElement | null;
                      if (input) addProtectedPath(input.value);
                    }}
                    className="px-4 py-2 bg-blue-600 text-white rounded hover:bg-blue-700 disabled:opacity-50"
                    disabled={!policy.protectedPaths.includes("") && true}
                  >
                    Add
                  </button>
                </div>
              </div>
            </div>

            {/* Telegram Chat ID */}
            <div className="mt-6 pt-6 border-t">
              <h3 className="font-medium text-gray-900 mb-2">Telegram Chat ID</h3>
              <p className="text-sm text-gray-600 mb-3">
                Receive Approve/Reject notifications in Telegram.
              </p>
              <input
                type="text"
                value={policy.telegramChatId || ""}
                placeholder="e.g. 123456789"
                onChange={(e) =>
                  setPolicy({ ...policy, telegramChatId: e.target.value })
                }
                className="w-full px-3 py-2 border border-gray-200 rounded text-sm"
              />
            </div>
          </div>
        </div>

        {/* Save Button */}
        <div className="mt-8">
          <button
            onClick={savePolicy}
            disabled={saving}
            className="px-6 py-2 bg-blue-600 text-white rounded hover:bg-blue-700 disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {saving ? "Saving..." : "Save Changes"}
          </button>
        </div>
      </div>
    </div>
  );
}
