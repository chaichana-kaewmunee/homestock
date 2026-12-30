import { useState, type FormEvent } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { Home } from "lucide-react";
import type { UserDTO } from "@homestock/shared";
import {
  Alert,
  Button,
  Card,
  ConfirmDialog,
  Input,
  PageHeader,
} from "../../components/ui/index";
import { apiRequest, ApiClientError } from "../../lib/api";
import { useApp } from "../../lib/context";

export function LoginPage() {
  const { setUser, refreshHouseholds } = useApp();
  const navigate = useNavigate();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await apiRequest<{ user: UserDTO }>("/api/auth/login", {
        method: "POST",
        body: JSON.stringify({ email, password }),
      });
      setUser(res.data.user);
      const list = await refreshHouseholds();
      navigate(list.length > 0 ? "/" : "/households");
    } catch (err) {
      setError(
        err instanceof ApiClientError ? err.message : "Unable to sign in"
      );
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-canvas px-4 py-8">
      <div className="w-full max-w-md space-y-6">
        <div className="flex flex-col items-center text-center">
          <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-brand-600 text-white shadow-sm">
            <Home className="h-6 w-6" aria-hidden="true" />
          </div>
          <h1 className="mt-4 text-2xl font-semibold tracking-tight text-stone-900">
            Sign in to HomeStock
          </h1>
          <p className="mt-1 text-sm text-stone-600">
            Track household inventory, expiration dates, and shopping lists.
          </p>
        </div>

        <Card className="p-6">
          <form onSubmit={handleSubmit} className="space-y-4">
            {error && <Alert message={error} onDismiss={() => setError(null)} />}
            <Input
              label="Email"
              name="email"
              type="email"
              autoComplete="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
            <Input
              label="Password"
              name="password"
              type="password"
              autoComplete="current-password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
            <div className="flex justify-end">
              <Link
                to="/forgot-password"
                className="text-xs font-medium text-brand-700 hover:underline"
              >
                Forgot password?
              </Link>
            </div>
            <Button type="submit" className="w-full" disabled={loading}>
              {loading ? "Signing in..." : "Sign in"}
            </Button>
          </form>
        </Card>

        <p className="text-center text-sm text-stone-600">
          Don&apos;t have an account?{" "}
          <Link
            to="/register"
            className="font-medium text-brand-700 hover:underline"
          >
            Create one
          </Link>
        </p>
      </div>
    </div>
  );
}

export function RegisterPage() {
  const { setUser, refreshHouseholds } = useApp();
  const navigate = useNavigate();
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await apiRequest<{ user: UserDTO }>("/api/auth/register", {
        method: "POST",
        body: JSON.stringify({ name, email, password }),
      });
      setUser(res.data.user);
      await refreshHouseholds();
      navigate("/households");
    } catch (err) {
      setError(
        err instanceof ApiClientError ? err.message : "Unable to register"
      );
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-canvas px-4 py-8">
      <div className="w-full max-w-md space-y-6">
        <div className="flex flex-col items-center text-center">
          <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-brand-600 text-white shadow-sm">
            <Home className="h-6 w-6" aria-hidden="true" />
          </div>
          <h1 className="mt-4 text-2xl font-semibold tracking-tight text-stone-900">
            Create your account
          </h1>
          <p className="mt-1 text-sm text-stone-600">
            Start managing your household pantry in minutes.
          </p>
        </div>

        <Card className="p-6">
          <form onSubmit={handleSubmit} className="space-y-4">
            {error && <Alert message={error} onDismiss={() => setError(null)} />}
            <Input
              label="Full name"
              name="name"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
            <Input
              label="Email"
              name="email"
              type="email"
              autoComplete="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
            <Input
              label="Password"
              name="password"
              type="password"
              autoComplete="new-password"
              required
              minLength={8}
              hint="Minimum 8 characters with at least one letter and one number."
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
            <Button type="submit" className="w-full" disabled={loading}>
              {loading ? "Creating account..." : "Create account"}
            </Button>
          </form>
        </Card>

        <p className="text-center text-sm text-stone-600">
          Already have an account?{" "}
          <Link
            to="/login"
            className="font-medium text-brand-700 hover:underline"
          >
            Sign in
          </Link>
        </p>
      </div>
    </div>
  );
}

export function ForgotPasswordPage() {
  const [email, setEmail] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (loading) return;
    setError(null);
    setSuccess(null);
    setLoading(true);
    try {
      const res = await apiRequest<{ requested: boolean; message: string }>(
        "/api/auth/forgot-password",
        {
          method: "POST",
          body: JSON.stringify({ email }),
        }
      );
      setSuccess(res.data.message);
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err.message
          : "Unable to process password reset request"
      );
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-canvas px-4 py-8">
      <div className="w-full max-w-md space-y-6">
        <div className="flex flex-col items-center text-center">
          <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-brand-600 text-white shadow-sm">
            <Home className="h-6 w-6" aria-hidden="true" />
          </div>
          <h1 className="mt-4 text-2xl font-semibold tracking-tight text-stone-900">
            Forgot password
          </h1>
          <p className="mt-1 text-sm text-stone-600">
            Enter your account email to receive a password reset link.
          </p>
        </div>

        <Card className="p-6">
          <form onSubmit={handleSubmit} className="space-y-4">
            {error && <Alert message={error} onDismiss={() => setError(null)} />}
            {success && <Alert variant="success" message={success} />}
            <Input
              label="Email"
              name="email"
              type="email"
              autoComplete="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
            <Button type="submit" className="w-full" disabled={loading}>
              {loading ? "Sending..." : "Send reset link"}
            </Button>
          </form>
        </Card>

        <p className="text-center text-sm text-stone-600">
          Remember your password?{" "}
          <Link
            to="/login"
            className="font-medium text-brand-700 hover:underline"
          >
            Back to sign in
          </Link>
        </p>
      </div>
    </div>
  );
}

export function ResetPasswordPage() {
  const [searchParams] = useSearchParams();
  const [token, setToken] = useState(searchParams.get("token") ?? "");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [resetDone, setResetDone] = useState(false);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (loading) return;
    setError(null);

    if (newPassword !== confirmPassword) {
      setError("Passwords do not match");
      return;
    }

    setLoading(true);
    try {
      await apiRequest<{ reset: boolean }>("/api/auth/reset-password", {
        method: "POST",
        body: JSON.stringify({ token: token.trim(), newPassword }),
      });
      setResetDone(true);
      setNewPassword("");
      setConfirmPassword("");
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err.message
          : "Unable to reset password"
      );
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-canvas px-4 py-8">
      <div className="w-full max-w-md space-y-6">
        <div className="flex flex-col items-center text-center">
          <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-brand-600 text-white shadow-sm">
            <Home className="h-6 w-6" aria-hidden="true" />
          </div>
          <h1 className="mt-4 text-2xl font-semibold tracking-tight text-stone-900">
            Reset password
          </h1>
          <p className="mt-1 text-sm text-stone-600">
            Choose a new strong password for your HomeStock account.
          </p>
        </div>

        <Card className="p-6">
          {resetDone ? (
            <div className="space-y-4">
              <Alert
                variant="success"
                message="Your password has been reset and all previous sessions were signed out."
              />
              <Link to="/login" className="block">
                <Button className="w-full">Sign in with new password</Button>
              </Link>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-4">
              {error && (
                <Alert message={error} onDismiss={() => setError(null)} />
              )}
              <Input
                label="Reset token"
                name="token"
                required
                value={token}
                onChange={(e) => setToken(e.target.value)}
              />
              <Input
                label="New password"
                name="newPassword"
                type="password"
                autoComplete="new-password"
                required
                minLength={8}
                hint="Minimum 8 characters with at least one letter and one number."
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
              />
              <Input
                label="Confirm new password"
                name="confirmPassword"
                type="password"
                autoComplete="new-password"
                required
                minLength={8}
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
              />
              <Button type="submit" className="w-full" disabled={loading}>
                {loading ? "Resetting..." : "Reset password"}
              </Button>
            </form>
          )}
        </Card>

        <p className="text-center text-sm text-stone-600">
          <Link
            to="/login"
            className="font-medium text-brand-700 hover:underline"
          >
            Back to sign in
          </Link>
        </p>
      </div>
    </div>
  );
}

export function EmailVerificationBanner() {
  const { user } = useApp();
  const [sending, setSending] = useState(false);
  const [status, setStatus] = useState<{
    variant: "success" | "error";
    text: string;
  } | null>(null);

  if (!user || user.emailVerifiedAt) return null;

  const handleResend = async () => {
    if (sending) return;
    setSending(true);
    setStatus(null);
    try {
      const res = await apiRequest<{ requested: boolean; message: string }>(
        "/api/auth/verify-email/request",
        { method: "POST" }
      );
      setStatus({ variant: "success", text: res.data.message });
    } catch (err) {
      setStatus({
        variant: "error",
        text:
          err instanceof ApiClientError
            ? err.message
            : "Unable to send verification email.",
      });
    } finally {
      setSending(false);
    }
  };

  return (
    <Card className="p-4 border-amber-200 bg-amber-50/70 space-y-2">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <p className="text-sm font-semibold text-amber-900">
            Email not verified
          </p>
          <p className="text-xs text-amber-800">
            Verify {user.email} before accepting household invitations.
          </p>
        </div>
        <Button
          type="button"
          variant="secondary"
          size="sm"
          disabled={sending}
          onClick={() => void handleResend()}
        >
          {sending ? "Sending..." : "Resend verification email"}
        </Button>
      </div>
      {status && (
        <Alert
          variant={status.variant}
          message={status.text}
          onDismiss={() => setStatus(null)}
        />
      )}
    </Card>
  );
}

export function ProfilePage() {
  const { user, setUser } = useApp();
  const navigate = useNavigate();
  const [name, setName] = useState(user?.name ?? "");
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [message, setMessage] = useState<{
    variant: "success" | "error";
    text: string;
  } | null>(null);
  const [logoutAllOpen, setLogoutAllOpen] = useState(false);
  const [loggingOutAll, setLoggingOutAll] = useState(false);
  const [savingName, setSavingName] = useState(false);
  const [savingPassword, setSavingPassword] = useState(false);

  const handleSaveName = async (e: FormEvent) => {
    e.preventDefault();
    if (savingName) return;
    setSavingName(true);
    setMessage(null);
    try {
      const res = await apiRequest<{ user: UserDTO }>("/api/users/me", {
        method: "PATCH",
        body: JSON.stringify({ name }),
      });
      setUser(res.data.user);
      setMessage({ variant: "success", text: "Profile updated." });
    } catch (err) {
      setMessage({
        variant: "error",
        text: err instanceof ApiClientError ? err.message : "Update failed",
      });
    } finally {
      setSavingName(false);
    }
  };

  const handlePasswordChange = async (e: FormEvent) => {
    e.preventDefault();
    if (savingPassword) return;
    setSavingPassword(true);
    setMessage(null);
    try {
      await apiRequest("/api/users/me/password", {
        method: "POST",
        body: JSON.stringify({ currentPassword, newPassword }),
      });
      setCurrentPassword("");
      setNewPassword("");
      setMessage({
        variant: "success",
        text: "Password changed. Other sessions have been revoked.",
      });
    } catch (err) {
      setMessage({
        variant: "error",
        text: err instanceof ApiClientError ? err.message : "Update failed",
      });
    } finally {
      setSavingPassword(false);
    }
  };

  const handleLogoutAll = async () => {
    setLoggingOutAll(true);
    setMessage(null);
    try {
      await apiRequest("/api/auth/logout-all", { method: "POST" });
      setUser(null);
      navigate("/login");
    } catch (err) {
      setMessage({
        variant: "error",
        text:
          err instanceof ApiClientError
            ? err.message
            : "Unable to sign out of all devices.",
      });
      setLogoutAllOpen(false);
    } finally {
      setLoggingOutAll(false);
    }
  };

  return (
    <div className="max-w-2xl space-y-6">
      <PageHeader title="User profile" subtitle={user?.email} />
      <EmailVerificationBanner />
      {message && (
        <Alert
          variant={message.variant}
          message={message.text}
          onDismiss={() => setMessage(null)}
        />
      )}

      <Card className="p-6">
        <h2 className="text-base font-semibold mb-4">Profile details</h2>
        <form onSubmit={handleSaveName} className="space-y-4">
          <Input
            label="Display name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            required
          />
          <Button type="submit" disabled={savingName}>
            {savingName ? "Saving..." : "Save changes"}
          </Button>
        </form>
      </Card>

      <Card className="p-6">
        <h2 className="text-base font-semibold mb-4">Change password</h2>
        <form onSubmit={handlePasswordChange} className="space-y-4">
          <Input
            label="Current password"
            type="password"
            autoComplete="current-password"
            value={currentPassword}
            onChange={(e) => setCurrentPassword(e.target.value)}
            required
          />
          <Input
            label="New password"
            type="password"
            autoComplete="new-password"
            hint="Minimum 8 characters with at least one letter and one number."
            value={newPassword}
            onChange={(e) => setNewPassword(e.target.value)}
            minLength={8}
            required
          />
          <Button type="submit" disabled={savingPassword}>
            {savingPassword ? "Updating..." : "Update password"}
          </Button>
        </form>
      </Card>

      <Card className="p-6 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-base font-semibold">Active sessions</h2>
          <p className="text-sm text-stone-600">
            Sign out of every browser and device immediately.
          </p>
        </div>
        <Button variant="danger" onClick={() => setLogoutAllOpen(true)}>
          Logout all devices
        </Button>
      </Card>

      <ConfirmDialog
        open={logoutAllOpen}
        title="Sign out of all devices?"
        description="Every active browser session and real-time connection for your account will be revoked immediately."
        confirmLabel="Logout all devices"
        variant="danger"
        loading={loggingOutAll}
        onConfirm={handleLogoutAll}
        onCancel={() => setLogoutAllOpen(false)}
      />
    </div>
  );
}

export function VerifyEmailPage() {
  const [searchParams] = useSearchParams();
  const { setUser } = useApp();
  const [token, setToken] = useState(searchParams.get("token") ?? "");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [verified, setVerified] = useState(false);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (loading) return;
    setError(null);
    setLoading(true);
    try {
      const res = await apiRequest<{ verified: boolean; user: UserDTO }>(
        "/api/auth/verify-email",
        {
          method: "POST",
          body: JSON.stringify({ token: token.trim() }),
        }
      );
      setUser(res.data.user);
      setVerified(true);
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err.message
          : "Unable to verify email address"
      );
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-canvas px-4 py-8">
      <div className="w-full max-w-md space-y-6">
        <div className="flex flex-col items-center text-center">
          <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-brand-600 text-white shadow-sm">
            <Home className="h-6 w-6" aria-hidden="true" />
          </div>
          <h1 className="mt-4 text-2xl font-semibold tracking-tight text-stone-900">
            Verify your email
          </h1>
          <p className="mt-1 text-sm text-stone-600">
            Confirm your email address to accept household invitations.
          </p>
        </div>

        <Card className="p-6">
          <form onSubmit={handleSubmit} className="space-y-4">
            {error && <Alert message={error} onDismiss={() => setError(null)} />}
            {verified && (
              <Alert
                variant="success"
                message="Your email address has been verified. You can now accept household invitations."
              />
            )}
            <Input
              label="Verification token"
              name="token"
              required
              value={token}
              onChange={(e) => setToken(e.target.value)}
            />
            <Button type="submit" className="w-full" disabled={loading || verified}>
              {loading ? "Verifying..." : verified ? "Verified" : "Verify email"}
            </Button>
          </form>
        </Card>

        <p className="text-center text-sm text-stone-600">
          <Link
            to="/households"
            className="font-medium text-brand-700 hover:underline"
          >
            Go to households
          </Link>
        </p>
      </div>
    </div>
  );
}
