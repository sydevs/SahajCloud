/**
 * India's states as SYCenters spells them (`West_Bengal`), with the name Mapbox
 * files them under and the language a class there is most likely held in.
 *
 * shortcut: `language` is the fallback for a centre SYCenters has not given a
 * `translation` yet — the state's main language, or null where it has no ISO
 * 639-1 code (Manipuri, Mizo, Khasi) or no one language. Drop it once every
 * centre carries a `translation`.
 */

export interface IndiaState {
  /** The English name Mapbox gives the state, which a town lookup is scoped by. */
  name: string
  language: null | string
}

export const INDIA_STATES: Readonly<Record<string, IndiaState>> = {
  Andaman_Nicobar: { name: 'Andaman and Nicobar Islands', language: 'hi' },
  Andhra_Pradesh: { name: 'Andhra Pradesh', language: 'te' },
  Arunachal_Pradesh: { name: 'Arunachal Pradesh', language: 'hi' },
  Assam: { name: 'Assam', language: 'as' },
  Bihar: { name: 'Bihar', language: 'hi' },
  Chandigarh: { name: 'Chandigarh', language: 'hi' },
  Chhattisgarh: { name: 'Chhattisgarh', language: 'hi' },
  Dadra_and_Nagar_Haveli: { name: 'Dadra and Nagar Haveli and Daman and Diu', language: 'gu' },
  Daman_and_Diu: { name: 'Dadra and Nagar Haveli and Daman and Diu', language: 'gu' },
  Delhi: { name: 'Delhi', language: 'hi' },
  Goa: { name: 'Goa', language: 'mr' },
  Gujarat: { name: 'Gujarat', language: 'gu' },
  Haryana: { name: 'Haryana', language: 'hi' },
  Himachal_Pradesh: { name: 'Himachal Pradesh', language: 'hi' },
  Jammu_Kashmir: { name: 'Jammu and Kashmir', language: 'hi' },
  Jharkhand: { name: 'Jharkhand', language: 'hi' },
  Karnataka: { name: 'Karnataka', language: 'kn' },
  Kerala: { name: 'Kerala', language: 'ml' },
  Ladakh: { name: 'Ladakh', language: 'hi' },
  Lakshadweep: { name: 'Lakshadweep', language: 'ml' },
  Madhya_Pradesh: { name: 'Madhya Pradesh', language: 'hi' },
  Maharashtra: { name: 'Maharashtra', language: 'mr' },
  Manipur: { name: 'Manipur', language: null },
  Meghalaya: { name: 'Meghalaya', language: null },
  Mizoram: { name: 'Mizoram', language: null },
  Nagaland: { name: 'Nagaland', language: null },
  Odisha: { name: 'Odisha', language: 'or' },
  Puducherry: { name: 'Puducherry', language: 'ta' },
  Punjab: { name: 'Punjab', language: 'pa' },
  Rajasthan: { name: 'Rajasthan', language: 'hi' },
  Sikkim: { name: 'Sikkim', language: 'ne' },
  Tamil_Nadu: { name: 'Tamil Nadu', language: 'ta' },
  Telangana: { name: 'Telangana', language: 'te' },
  Tripura: { name: 'Tripura', language: 'bn' },
  Uttar_Pradesh: { name: 'Uttar Pradesh', language: 'hi' },
  Uttarakhand: { name: 'Uttarakhand', language: 'hi' },
  West_Bengal: { name: 'West Bengal', language: 'bn' },
}
