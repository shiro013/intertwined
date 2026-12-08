import { config } from '../config.js';
import { verifyJwt } from '../auth/jwt.js';
import { httpError } from '../errors.js';

function makeAuth({ allowPending }) {
  return (req, _res, next) => {
    const [scheme, token] = String(req.get('authorization') ?? '').split(' ');
    const payload = scheme === 'Bearer' ? verifyJwt(token, config.jwtSecret) : null;
    if (!payload || payload.typ !== 'access' || !payload.sub) {
      return next(httpError(401, 'unauthorized', 'Please sign in again.'));
    }
    // "pend" = the password was right but the authenticator code has not been entered yet.
    // That limited session can only be used to enter the code (or a recovery code).
    const pending = payload.pend === true;
    if (pending && !allowPending) {
      return next(httpError(401, 'mfa_required', 'Enter the code from your authenticator app to continue.'));
    }
    req.user = { id: payload.sub, mfa: payload.mfa === true, pending };
    next();
  };
}

/** Requires "Authorization: Bearer <access token>". Puts { id, mfa, pending } on req.user. */
export const requireAuth = makeAuth({ allowPending: false });

/** Same, but also accepts the limited session of someone who still has to enter their 2FA code. */
export const requireAuthAllowPending = makeAuth({ allowPending: true });
