export default function Home() {
  return (
    <main className="flex min-h-screen flex-col items-center justify-center bg-gray-50 p-4">
      <div className="max-w-2xl text-center">
        <div className="inline-flex items-center justify-center w-12 h-12 rounded-full bg-blue-600 mb-4">
          <span className="text-white font-bold text-lg">GG</span>
        </div>
        <h1 className="text-3xl font-bold text-gray-900 mb-2">
          GitGuard
        </h1>
        <p className="text-lg text-gray-600 mb-8">
          Security guard proxy between AI coding agents and GitHub
        </p>
        <div className="flex flex-col sm:flex-row gap-4 justify-center">
          <a
            href="/api/auth/sign-in/github"
            className="px-6 py-3 bg-blue-600 text-white rounded-lg font-medium hover:bg-blue-700 transition-colors"
          >
            Sign in with GitHub
          </a>
          <a
            href="/dashboard"
            className="px-6 py-3 bg-white text-gray-900 rounded-lg font-medium border border-gray-200 hover:bg-gray-50 transition-colors"
          >
            Dashboard
          </a>
        </div>
        <div className="mt-8 grid grid-cols-1 sm:grid-cols-3 gap-6 text-sm text-gray-500">
          <div>🔐 Secret scanning</div>
          <div>🛡️ Protected paths</div>
          <div>📱 Telegram approvals</div>
        </div>
      </div>
    </main>
  );
}
