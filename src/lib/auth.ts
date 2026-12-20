import { Amplify } from 'aws-amplify';
import { fetchAuthSession, signIn, getCurrentUser, signOut } from 'aws-amplify/auth';
import { generateClient } from 'aws-amplify/api';
import type { Buddy } from './trail';
const userPoolId = process.env.NEXT_PUBLIC_COGNITO_POOL_ID,
  userPoolClientId = process.env.NEXT_PUBLIC_COGNITO_CLIENT_ID;
const endpoint = process.env.NEXT_PUBLIC_APPSYNC_ENDPOINT;
if (userPoolId && userPoolClientId)
  Amplify.configure({
    Auth: { Cognito: { userPoolId, userPoolClientId } },
    ...(endpoint
      ? {
          API: {
            GraphQL: { endpoint, region: userPoolId.split('_')[0], defaultAuthMode: 'userPool' as const },
          },
        }
      : {}),
  });
export async function token() {
  return (await fetchAuthSession()).tokens?.accessToken.toString();
}
export async function currentAccount() {
  return (await getCurrentUser()).username;
}
export async function login(username: string, password: string) {
  const result = await signIn({ username, password });
  if (!result.isSignedIn)
    throw Error('Sign-in requires another step. Complete your account setup with the group administrator.');
}
export const logout = () => signOut();
export async function groupPositions(code: string): Promise<Buddy[]> {
  if (!endpoint) return [];
  const client = generateClient();
  const result = await client.graphql({
    query: `query Positions($code:String!){groupPositions(code:$code){id name lat lon alt battery status at}}`,
    variables: { code },
    authMode: 'userPool',
  });
  if (!('data' in result)) return [];
  const data = result.data as { groupPositions?: Buddy[] };
  return (data.groupPositions ?? []).map((b) => ({ ...b, demo: false }));
}
