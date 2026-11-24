import { Client as ElasticsearchClient, Transport } from '@elastic/elasticsearch';
import { env } from '../config/env';

// @elastic/elasticsearch v9 hardcodes compatible-with=9 in Transport's vendoredHeaders.
// Subclass Transport to pass compatible-with=8 before Transport copies them to internal symbols.
class Es8CompatTransport extends Transport {
  constructor(opts: ConstructorParameters<typeof Transport>[0]) {
    super({
      ...opts,
      vendoredHeaders: {
        jsonContentType: 'application/vnd.elasticsearch+json; compatible-with=8',
        ndjsonContentType: 'application/vnd.elasticsearch+x-ndjson; compatible-with=8',
        accept: 'application/vnd.elasticsearch+json; compatible-with=8,text/plain',
      },
    });
  }
}

export const esClient = new ElasticsearchClient({
  node: env.ELASTICSEARCH_URL,
  Transport: Es8CompatTransport,
});

export const EMAIL_INDEX = 'emails';
