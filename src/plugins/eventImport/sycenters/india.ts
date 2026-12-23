/**
 * India's states as SYCenters spells them (`West_Bengal`), with the name Mapbox
 * files them under, the ISO 3166-2 code a state region is matched and created by
 * (Mapbox's, which are ISO's since 2023), and the language a class there is most
 * likely held in.
 *
 * shortcut: `language` is the fallback for a centre SYCenters has not given a
 * `translation` yet — the state's main language, or null where it has no ISO
 * 639-1 code (Manipuri, Mizo, Khasi) or no one language. Drop it once every
 * centre carries a `translation`.
 */

/** India keeps one time zone. */
export const INDIA_TIMEZONE = 'Asia/Kolkata'

export interface IndiaState {
  /** The English name Mapbox gives the state, which a town lookup is scoped by. */
  name: string
  isoCode: string
  language: null | string
}

export const INDIA_STATES: Readonly<Record<string, IndiaState>> = {
  Andaman_Nicobar: { name: 'Andaman and Nicobar Islands', isoCode: 'IN-AN', language: 'hi' },
  Andhra_Pradesh: { name: 'Andhra Pradesh', isoCode: 'IN-AP', language: 'te' },
  Arunachal_Pradesh: { name: 'Arunachal Pradesh', isoCode: 'IN-AR', language: 'hi' },
  Assam: { name: 'Assam', isoCode: 'IN-AS', language: 'as' },
  Bihar: { name: 'Bihar', isoCode: 'IN-BR', language: 'hi' },
  Chandigarh: { name: 'Chandigarh', isoCode: 'IN-CH', language: 'hi' },
  Chhattisgarh: { name: 'Chhattisgarh', isoCode: 'IN-CG', language: 'hi' },
  Dadra_and_Nagar_Haveli: {
    name: 'Dadra and Nagar Haveli and Daman and Diu',
    isoCode: 'IN-DH',
    language: 'gu',
  },
  Daman_and_Diu: {
    name: 'Dadra and Nagar Haveli and Daman and Diu',
    isoCode: 'IN-DH',
    language: 'gu',
  },
  Delhi: { name: 'Delhi', isoCode: 'IN-DL', language: 'hi' },
  Goa: { name: 'Goa', isoCode: 'IN-GA', language: 'mr' },
  Gujarat: { name: 'Gujarat', isoCode: 'IN-GJ', language: 'gu' },
  Haryana: { name: 'Haryana', isoCode: 'IN-HR', language: 'hi' },
  Himachal_Pradesh: { name: 'Himachal Pradesh', isoCode: 'IN-HP', language: 'hi' },
  Jammu_Kashmir: { name: 'Jammu and Kashmir', isoCode: 'IN-JK', language: 'hi' },
  Jharkhand: { name: 'Jharkhand', isoCode: 'IN-JH', language: 'hi' },
  Karnataka: { name: 'Karnataka', isoCode: 'IN-KA', language: 'kn' },
  Kerala: { name: 'Kerala', isoCode: 'IN-KL', language: 'ml' },
  Ladakh: { name: 'Ladakh', isoCode: 'IN-LA', language: 'hi' },
  Lakshadweep: { name: 'Lakshadweep', isoCode: 'IN-LD', language: 'ml' },
  Madhya_Pradesh: { name: 'Madhya Pradesh', isoCode: 'IN-MP', language: 'hi' },
  Maharashtra: { name: 'Maharashtra', isoCode: 'IN-MH', language: 'mr' },
  Manipur: { name: 'Manipur', isoCode: 'IN-MN', language: null },
  Meghalaya: { name: 'Meghalaya', isoCode: 'IN-ML', language: null },
  Mizoram: { name: 'Mizoram', isoCode: 'IN-MZ', language: null },
  Nagaland: { name: 'Nagaland', isoCode: 'IN-NL', language: null },
  Odisha: { name: 'Odisha', isoCode: 'IN-OD', language: 'or' },
  Puducherry: { name: 'Puducherry', isoCode: 'IN-PY', language: 'ta' },
  Punjab: { name: 'Punjab', isoCode: 'IN-PB', language: 'pa' },
  Rajasthan: { name: 'Rajasthan', isoCode: 'IN-RJ', language: 'hi' },
  Sikkim: { name: 'Sikkim', isoCode: 'IN-SK', language: 'ne' },
  Tamil_Nadu: { name: 'Tamil Nadu', isoCode: 'IN-TN', language: 'ta' },
  Telangana: { name: 'Telangana', isoCode: 'IN-TG', language: 'te' },
  Tripura: { name: 'Tripura', isoCode: 'IN-TR', language: 'bn' },
  Uttar_Pradesh: { name: 'Uttar Pradesh', isoCode: 'IN-UP', language: 'hi' },
  Uttarakhand: { name: 'Uttarakhand', isoCode: 'IN-UK', language: 'hi' },
  West_Bengal: { name: 'West Bengal', isoCode: 'IN-WB', language: 'bn' },
}
