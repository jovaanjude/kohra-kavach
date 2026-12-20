import { ApiGatewayManagementApiClient, PostToConnectionCommand } from '@aws-sdk/client-apigatewaymanagementapi';

/** Sends one message; resolves to 'gone' when the connection no longer exists (HTTP 410). */
export type Poster = (connectionId: string, message: object) => Promise<'sent' | 'gone'>;

type ClientConfig = ConstructorParameters<typeof ApiGatewayManagementApiClient>[0];

export function apiGatewayPoster(endpoint: string | undefined, config: ClientConfig = {}): Poster {
  let client: ApiGatewayManagementApiClient | undefined;
  return async (connectionId, message) => {
    // Two attempts: a warning that needs a third is close to the 6 s Lambda timeout.
    client ??= new ApiGatewayManagementApiClient({ endpoint, maxAttempts: 2, ...config });
    try {
      await client.send(new PostToConnectionCommand({ ConnectionId: connectionId, Data: JSON.stringify(message) }));
      return 'sent';
    } catch (e) {
      if ((e as Error).name === 'GoneException') return 'gone';
      throw e;
    }
  };
}
