/**
 * How films play on this display, as its admin chose: whether the reviewed
 * captions and transcripts are offered, and how loud the films are.
 *
 * The kiosk app passes its saved choice on the address it opens, as it does
 * the attract settings. Each value is checked against a fixed list and
 * anything else falls back to the default (captions and transcripts on, full
 * volume), so a mistyped address can only ever offer more, never silence a
 * film by accident. Visitors are given no volume control: it is the
 * display's, set in the admin panel.
 */
export const volumeChoices = [10, 25, 50, 75, 100] as const;

export type FilmSettings = {
  readonly captions: boolean;
  readonly transcripts: boolean;
  /** 0.1 to 1, for the video element. */
  readonly volume: number;
};

export const filmDefaults: FilmSettings = { captions: true, transcripts: true, volume: 1 };

export function readFilmSettings(search: string): FilmSettings {
  const params = new URLSearchParams(search);
  const percent = Number(params.get('volume'));
  return {
    captions: params.get('captions') !== '0',
    transcripts: params.get('transcripts') !== '0',
    volume: (volumeChoices as readonly number[]).includes(percent) ? percent / 100 : filmDefaults.volume,
  };
}
