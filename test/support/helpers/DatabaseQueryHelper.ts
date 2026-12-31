/**
Deterministic paged GET /evaluations test double. Login, registration and
other application routes remain real. This helper tests frontend query
orchestration, not the backend filtering algorithm.
*/
export interface DatabaseQuery {
  createdAtBefore?: string;
  createdAtFrom?: string;
  limit: number;
  offset: number;
  operator: string;
  order: string[];
  searchFields: string[];
  useClause: boolean;
}

interface Scan {
  createdAt: string;
  editable: boolean;
  evaluationTags: [];
  filename: string;
  groups: [];
  id: string;
  public: boolean;
  updatedAt: string;
}

function arrayParam(params: URLSearchParams, name: string): string[] {
  const values: string[] = [];
  params.forEach((value, key) => {
    // Accept Axios's repeated, bracketed or indexed array encoding.
    if (key === name || key === `${name}[]`
      || new RegExp(String.raw`^${name}\[\d+\]$`).test(key)) {
      values.push(value);
    }
  });
  return values;
}

export function readDatabaseQuery(url: string): DatabaseQuery {
  const params = new URL(url).searchParams;
  return {
    createdAtBefore: params.get('createdAtBefore') || undefined,
    createdAtFrom: params.get('createdAtFrom') || undefined,
    limit: Number(params.get('limit')),
    offset: Number(params.get('offset')),
    operator: params.get('operator') || '',
    order: arrayParam(params, 'order'),
    searchFields: arrayParam(params, 'searchFields'),
    useClause: params.get('useClause') === 'true',
  };
}

export default class DatabaseQueryHelper {
  readonly queries: DatabaseQuery[] = [];
  records: Scan[];
  failNext = false;

  constructor(count = 275) {
    this.records = Array.from({ length: count }, (_, index): Scan => {
      const date = new Date(Date.UTC(2025, 0, 1) + index * 1000).toISOString();
      const number = String(index + 1).padStart(4, '0');
      return {
        id: String(index + 1),
        filename: `${index % 2 === 0 ? 'Windows' : 'Linux'}-${number}`,
        createdAt: date,
        updatedAt: date,
        groups: [],
        evaluationTags: [],
        editable: false,
        public: true,
      };
    });
  }

  /**
  Record only paginated list requests, not individual evaluation reads.
  */
  intercept(): void {
    cy.intercept({ method: 'GET', pathname: '**/evaluations' }, (request) => {
      if (!new URL(request.url).searchParams.has('limit')) {
        return;
      }
      request.alias = 'databaseList';
      const query = readDatabaseQuery(request.url);
      this.queries.push(query);
      if (this.failNext) {
        this.failNext = false;
        request.reply({ statusCode: 500, body: { message: 'Test retrieval failure' } });
        return;
      }

      const matching = this.matching(query);
      request.reply({
        statusCode: 200,
        body: {
          evaluations: matching.slice(query.offset, query.offset + query.limit),
          totalCount: matching.length,
        },
      });
    });
  }

  /**
  Produce predictable filename matches and sort order. Fixture rows have no
  groups or tags; these fields are used only to verify the sent payload.
  */
  matching(query: DatabaseQuery): Scan[] {
    const rows = this.records.filter((row) => {
      if (query.createdAtFrom && query.createdAtBefore) {
        return row.createdAt >= query.createdAtFrom && row.createdAt < query.createdAtBefore;
      }
      if (!query.useClause) {
        return true;
      }
      const active = query.searchFields.map((value, index) => ({
        index,
        terms: value.replace(/^\(|\)$/g, '').split('|').filter(Boolean),
      })).filter(field => field.terms.length > 0);
      if (active.length === 0) {
        return true;
      }
      const matches = active.map(field =>
        field.index === 0 && field.terms.some(term =>
          row.filename.toLowerCase().includes(term.toLowerCase())));
      return query.operator === 'AND'
        ? matches.every(Boolean)
        : matches.some(Boolean);
    });

    const field = query.order[0];
    const direction = query.order.at(-1) === 'DESC' ? -1 : 1;
    return rows.sort((left, right) => {
      if (field === 'filename' || field === 'createdAt') {
        return direction * left[field].localeCompare(right[field]);
      }
      return 0;
    });
  }

  filenames(offset: number, limit: number): string[] {
    const query = this.queries.at(-1);
    if (!query) {
      throw new Error('No database query has been recorded.');
    }
    return this.matching(query)
      .slice(offset, offset + limit)
      .map(row => row.filename);
  }

  /**
  Wait for an expected GET and inspect its actual URL parameters.
  */
  expectRequest(expected: Partial<DatabaseQuery>): void {
    cy.wait('@databaseList').then((interception) => {
      expect(readDatabaseQuery(interception.request.url)).to.deep.include(expected);
    });
  }

  expectCount(count: number): void {
    cy.then(() => {
      expect(this.queries, 'paginated GET requests').to.have.length(count);
    });
  }

  /**
  Negative network assertions need an observation interval after the UI
  settles. This bounded quiet window is used only to detect unexpected GETs,
  never instead of waiting for an expected request or DOM state.
  */
  expectNoAdditionalRequests(count: number): void {
    cy.then(() => new Cypress.Promise<void>(resolve => setTimeout(resolve, 300)));
    this.expectCount(count);
  }
}
