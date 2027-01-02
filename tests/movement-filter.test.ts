import { describe, expect, it } from 'vitest';
import { periodRange } from '../src/domain/periods';
import {
  activeAccounts,
  activePeriod,
  changeBase,
  chooseAccounts,
  covers,
  dayTitle,
  filterFromUrl,
  hintRows,
  isPeriodChosen,
  monthChoices,
  periodChoices,
  periodLabel,
  rangeToRead,
  START_FILTER,
  startPeriod,
  withoutAccounts,
  withoutPeriod,
  withPeriod,
  withQuery,
} from '../src/client/lib/movement-filter';

const TODAY = '2027-01-02';
const YEAR = '2026-02-01_2027-01-31';

describe('periodo di partenza dei movimenti', () => {
  it('a gennaio comprende i mesi dell’anno prima', () => {
    expect(startPeriod(TODAY)).toBe(YEAR);
    expect(activePeriod(START_FILTER, TODAY)).toBe(YEAR);
    expect(periodLabel(YEAR, TODAY)).toBe('Ultimi 12 mesi');
    expect(isPeriodChosen(START_FILTER)).toBe(false);
  });

  it('a dicembre resta distinto dall’anno intero scelto apposta', () => {
    const today = '2026-12-31';
    expect(periodRange(startPeriod(today))).toEqual(periodRange('2026'));
    expect(periodLabel(startPeriod(today), today)).toBe('Ultimi 12 mesi');
    expect(periodLabel('2026', today)).toBe('Anno 2026');
    const { options } = periodChoices('2026', [2026, 2025], today);
    expect(new Set(options.map((item) => item.value)).size).toBe(
      options.length,
    );
  });

  it('segue il calendario se l’app resta aperta', () => {
    expect(activePeriod(START_FILTER, '2027-02-01')).toBe(
      '2026-03-01_2027-02-28',
    );
  });
});

describe('indirizzi che aprono i movimenti', () => {
  it('tiene il periodo e i filtri scritti dalle altre sezioni', () => {
    expect(
      filterFromUrl('?tipo=da-confermare&periodo=2026&conto=di:', TODAY),
    ).toMatchObject({ period: '2026', direction: 'hint', accountId: 'di:' });
    expect(
      filterFromUrl('?mese=2026-12&persona=p1&categoria=casa', TODAY),
    ).toMatchObject({
      period: '2026-12',
      memberId: 'p1',
      categoryId: 'casa',
    });
    expect(
      filterFromUrl('?periodo=2026&tipo=eccezionali', TODAY),
    ).toMatchObject({ period: '2026', direction: 'exceptional' });
  });

  it('senza un periodo valido parte dagli ultimi 12 mesi', () => {
    for (const search of ['', '?conto=c1', '?periodo=ieri', `?periodo=${YEAR}`])
      expect(filterFromUrl(search, TODAY).period).toBeNull();
  });
});

describe('conti di partenza dei movimenti', () => {
  const GIULIA = 'di:p1';
  const open = (search: string, scope: string) =>
    activeAccounts(filterFromUrl(search, TODAY), scope);

  it('sono quelli della vista scelta nel resto dell’app', () => {
    expect(open('', '')).toBe('');
    expect(open('?periodo=2026', GIULIA)).toBe(GIULIA);
    // Cambiata altrove, la segue senza dover azzerare i filtri.
    expect(activeAccounts(START_FILTER, 'di:f1')).toBe('di:f1');
  });

  it('un conto o una persona nell’indirizzo vincono sulla vista', () => {
    expect(open('?conto=c1', GIULIA)).toBe('c1');
    expect(open('?conto=di:f1', GIULIA)).toBe('di:f1');
    // «Ha pagato nel 2027» conta su tutti i conti della famiglia.
    expect(open('?persona=p2', GIULIA)).toBe('');
    expect(open('?tipo=da-confermare&conto=', GIULIA)).toBe('');
  });

  it('scegliere una persona cambia la vista; un conto solo no', () => {
    const people = [GIULIA, 'di:'];
    expect(chooseAccounts(START_FILTER, 'di:', people)).toEqual({
      filter: START_FILTER,
      scope: 'di:',
    });
    expect(chooseAccounts(START_FILTER, '', people).scope).toBe('');
    const one = chooseAccounts(START_FILTER, 'c1', people);
    expect(one).toEqual({ filter: { ...START_FILTER, accountId: 'c1' } });
  });

  it('tolto il conto si torna alla vista, tolta la vista alla famiglia', () => {
    const at = (accountId: string | null) => ({ ...START_FILTER, accountId });
    expect(withoutAccounts(at('c1'), GIULIA)).toEqual({ filter: at(null) });
    expect(withoutAccounts(at(''), GIULIA)).toEqual({ filter: at(null) });
    for (const same of [null, GIULIA])
      expect(withoutAccounts(at(same), GIULIA)).toEqual({
        filter: at(null),
        scope: '',
      });
  });
});

describe('ricerca in tutti i periodi', () => {
  const december = withPeriod(
    { ...START_FILTER, accountId: 'c1' },
    '2026-12',
    TODAY,
  );

  it('scrivere apre a tutti i periodi e lascia gli altri filtri', () => {
    const found = withQuery(december, 'dentist');
    expect(activePeriod(found, TODAY)).toBe('');
    expect(found.accountId).toBe('c1');
    expect(isPeriodChosen(found)).toBe(false);
    expect(periodLabel(activePeriod(found, TODAY), TODAY)).toBe(
      'Tutti i periodi',
    );
    // Degli spazi non sono una ricerca.
    expect(activePeriod(withQuery(december, '  '), TODAY)).toBe('2026-12');
  });

  it('cancellando si torna al periodo di prima', () => {
    const back = withQuery(withQuery(december, 'dentist'), '');
    expect(activePeriod(back, TODAY)).toBe('2026-12');
  });

  it('un periodo scelto mentre si cerca restringe, finché non si toglie', () => {
    const narrow = withPeriod(
      withQuery(START_FILTER, 'dentist'),
      '2026',
      TODAY,
    );
    expect(activePeriod(narrow, TODAY)).toBe('2026');
    expect(activePeriod(withQuery(narrow, 'dentista'), TODAY)).toBe('2026');
    expect(isPeriodChosen(narrow)).toBe(true);
    expect(activePeriod(withoutPeriod(narrow), TODAY)).toBe('');
  });

  it('legge dal primo all’ultimo anno, ma solo se serve', () => {
    const all = rangeToRead('', [2027, 2026, 2024])!;
    expect(all).toEqual({ from: '2024-01-01', to: '2027-12-31' });
    expect(rangeToRead('', [])).toBeUndefined();
    const read = { from: '2026-01-01', to: '2027-12-31' };
    expect(covers(read, all)).toBe(false);
    expect(covers(read, rangeToRead(YEAR, [])!)).toBe(true);
  });
});

describe('scelta del periodo', () => {
  it('propone dodici mesi, tutto e gli anni, dal più recente', () => {
    expect(
      periodChoices(YEAR, [2026, 2024], TODAY).options.map(
        (item) => item.label,
      ),
    ).toEqual([
      'Ultimi 12 mesi',
      'Tutti i periodi',
      'Anno 2027',
      'Anno 2026',
      'Anno 2024',
    ]);
  });

  it('tiene il periodo arrivato da un’altra sezione', () => {
    const { value, options } = periodChoices(
      '2026-05-10_2026-07-15',
      [2026],
      TODAY,
    );
    expect(options[0]).toEqual({ value, label: '10 mag – 15 lug 2026' });
  });

  it('un mese sta dentro il suo anno, che si può cambiare', () => {
    expect(periodChoices('2026-12', [], TODAY).value).toBe('2026');
    const { value, options } = monthChoices('2026-12', TODAY);
    expect(options).toHaveLength(13);
    expect(options.find((item) => item.value === value)?.label).toBe(
      'Dicembre',
    );
    expect(changeBase('2026-12', '2025')).toBe('2025-12');
    expect(changeBase('2026-12', '')).toBe('');
    expect(changeBase(YEAR, '2025')).toBe('2025');
  });

  it('fra due anni i mesi dicono l’anno, dal più vicino', () => {
    expect(
      monthChoices(YEAR, TODAY)
        .options.slice(0, 3)
        .map((item) => item.label),
    ).toEqual(['Tutti i mesi', 'Gennaio 2027', 'Dicembre 2026']);
  });
});

describe('righe dei movimenti', () => {
  it('chiede di un giroconto una volta per coppia', () => {
    const rows = [
      { id: 'a', hintId: 'b' },
      { id: 'x', hintId: null },
      { id: 'b', hintId: 'a' },
      // L'altra metà è nascosta da un filtro: la domanda resta qui.
      { id: 'c', hintId: 'd' },
    ];
    expect([...hintRows(rows)]).toEqual(['a', 'c']);
  });

  it('scrive l’anno solo se non è quello in corso', () => {
    expect(dayTitle('2027-01-01', TODAY)).toBe('venerdì 1 gennaio');
    expect(dayTitle('2026-12-18', TODAY)).toBe('venerdì 18 dicembre 2026');
  });
});
