import { afterEach, describe, expect, it, vi } from 'vitest';
import { ThesaurusService } from './thesaurus.service';

describe('ThesaurusService', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('loads the Spanish UTF-8 asset directly and shares it across locale variants', async () => {
    const data = 'UTF-8\nrápido|1\n(adjetivo)|rápido|veloz|ágil\n';
    const fetchAsset = vi.fn(async () => new Response(data));
    vi.stubGlobal('fetch', fetchAsset);
    vi.stubGlobal('DecompressionStream', undefined);
    const service = new ThesaurusService();

    const results = await service.lookup('es-MX', 'RA\u0301PIDO');
    expect(results[0].synonyms.map(synonym => synonym.replacement)).toEqual(['veloz', 'ágil']);
    expect(await service.lookup('es_ES', 'rápido')).toEqual(results);
    expect(fetchAsset).toHaveBeenCalledExactlyOnceWith(new URL('thesauri/es.dat', document.baseURI));
  });
});
