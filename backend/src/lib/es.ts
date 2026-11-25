import { Client as ElasticsearchClient, Transport } from '@elastic/elasticsearch';
import { env } from '../config/env';

const isBonsaiOpenSearch = env.ELASTICSEARCH_URL.includes('bonsai');

class EsCompatTransport extends Transport {
  constructor(opts: ConstructorParameters<typeof Transport>[0]) {
    super({
      ...opts,
      ...(isBonsaiOpenSearch ? { productCheck: undefined } : {}),
      vendoredHeaders: isBonsaiOpenSearch
        ? {
            jsonContentType: 'application/json',
            ndjsonContentType: 'application/x-ndjson',
            accept: 'application/json,text/plain',
          }
        : {
            jsonContentType: 'application/vnd.elasticsearch+json; compatible-with=8',
            ndjsonContentType: 'application/vnd.elasticsearch+x-ndjson; compatible-with=8',
            accept: 'application/vnd.elasticsearch+json; compatible-with=8,text/plain',
          },
    });
  }
}

export const esClient = new ElasticsearchClient({
  node: env.ELASTICSEARCH_URL,
  Transport: EsCompatTransport,
});

export const EMAIL_INDEX = 'emails';
