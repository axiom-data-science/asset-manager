import { OIDC_POST_LOGOUT_REDIRECT_URI, OIDC_SCOPE, JWT_OVERRIDE } from '@/config/config'
import type { IAuth } from '@/types/types'
import { useAuth as useOIDCAuth } from 'react-oidc-context'
import { useNavigate } from 'react-router-dom'
import { jwtDecode, type JwtPayload } from 'jwt-decode';

export const userIsAdmin = (roles: string[] | undefined): boolean => {
  if (!roles) return false
  return roles.find((r) => r.match(/admin/)) !== undefined
}

export const userIsSuperAdmin = (roles: string[] | undefined): boolean => {
  if (!roles) return false
  return roles.find((r) => r.match(/superadmin/)) !== undefined
}

export type JwtPayloadWithExtra = JwtPayload & {
  roles?: string[]
  name?: string,
  email?: string
}

export const getAuthIfJWTOverride = () : IAuth|null => {

  if ( typeof JWT_OVERRIDE !== 'undefined' && JWT_OVERRIDE != '' ) {

    try {
      const decoded = jwtDecode<JwtPayloadWithExtra>( JWT_OVERRIDE )
      const roles: string[] = (decoded.roles as string[]) ?? []
      const isAdmin = userIsAdmin(roles)
      const isSuperAdmin = userIsSuperAdmin(roles)

      return {
        isAdmin,
        isSuperAdmin,
        isLoading: false,
        isAuthenticated: true,
        login: async () => {},
        logout: async () => {},
        user: {
          access_token: JWT_OVERRIDE,
          expires_at: decoded.exp ? new Date( decoded.exp * 1000) : new Date(),
          scope: OIDC_SCOPE ? OIDC_SCOPE.split(' ') : [],
          profile: {
            sub: decoded.sub,
            name: decoded.name,
            email: decoded.email
          }
        }
      }
    } catch (err) {
      console.error( `Unable to decode override JWT: ${err}`)
      return null
    }
  }

  return null
}


export const useAuth = (): IAuth => {

  const overriddenAuth = getAuthIfJWTOverride();

  if (overriddenAuth != null ) {
    return overriddenAuth
  }

  const auth = useOIDCAuth()
  if (!auth.isLoading && !auth.isAuthenticated && auth.user) {
    console.log('User is not authenticated, clearing storage and removing user.')
    // Clear storage manually if your library doesn't auto-clean
    localStorage.clear();
    sessionStorage.clear();

    // Or use the library's built-in signout/remove user method
    auth.removeUser();
  }
  const [firstName, lastName] = auth.user?.profile?.given_name
    ? auth.user.profile.given_name.split(' ')
    : [null, null]
  const navigate = useNavigate()
  const roles: string[] = (auth.user?.profile?.roles as string[]) ?? []
  const isAdmin = userIsAdmin(roles)
  const isSuperAdmin = userIsSuperAdmin(roles)
  return {
    ...auth,
    isAdmin,
    isSuperAdmin,
    logout: async () => {
      console.log('Session state:', auth.user?.session_state)
      if (auth.user !== undefined && auth.user !== null && !auth.user.expired) {
        auth.signoutRedirect({
          post_logout_redirect_uri: OIDC_POST_LOGOUT_REDIRECT_URI,
        })
      } else {
        auth.revokeTokens()
        navigate('/login')
      }
    },
    login: async () => {
      const path = window.location.pathname
      const href = window.location.href
      const redirect_uri =
        path === '/loggedout' || path === '/' ? `${window.location.origin}/authed` : href
      auth.signinRedirect({
        redirect_uri,
      })
    },
    user: auth.isAuthenticated && auth.user
      ? {
        access_token: auth.user.access_token,
        expires_at: auth.user.expires_at ? new Date(auth.user.expires_at * 1000) : new Date(),
        scope: auth.user.scope ? auth.user.scope.split(' ') : [],
        profile: {
          sub: auth.user.profile?.sub,
          name: auth.user.profile?.name,
          email: auth.user.profile?.email,
          firstName,
          lastName,
          isAdmin,
          ...Object.fromEntries(
            Object.entries(auth.user.profile || {}).filter(
              ([key]) => !['sub', 'name', 'email'].includes(key)
            )
          ),
        },
      }
      : null,
  }
}
