import type { Locale } from '@/i18n/locales';
import type { MessageTree } from '@/i18n/messages';
import en from './messages/en.json';
import slpEn from './messages/slp-en.json';
import slpVi from './messages/slp-vi.json';
import slpAr from './messages/slp-ar.json';
import slpEsES from './messages/slp-es-ES.json';
import slpFa from './messages/slp-fa.json';
import slpFr from './messages/slp-fr.json';
import slpId from './messages/slp-id.json';
import slpIt from './messages/slp-it.json';
import slpKo from './messages/slp-ko.json';
import slpPtBR from './messages/slp-pt-BR.json';
import slpRu from './messages/slp-ru.json';
import slpTr from './messages/slp-tr.json';
import slpUk from './messages/slp-uk.json';
import slpZhCN from './messages/slp-zh-CN.json';
import slpZhTW from './messages/slp-zh-TW.json';
import ar from './messages/ar.json';
import esES from './messages/es-ES.json';
import fa from './messages/fa.json';
import fr from './messages/fr.json';
import id from './messages/id.json';
import it from './messages/it.json';
import ko from './messages/ko.json';
import ptBR from './messages/pt-BR.json';
import ru from './messages/ru.json';
import tr from './messages/tr.json';
import uk from './messages/uk.json';
import vi from './messages/vi.json';
import zhCN from './messages/zh-CN.json';
import zhTW from './messages/zh-TW.json';

// The messages this build adds through the cloud seam. English merges into the typed
// catalogue; another language returns its own tree, and a missing key falls back to
// English.
export const cloudMessages = { forms: en, slp: slpEn };

const TRANSLATED: Partial<Record<Locale, MessageTree>> = {
  ar: { forms: ar, slp: slpAr },
  'es-ES': { forms: esES, slp: slpEsES },
  fa: { forms: fa, slp: slpFa },
  fr: { forms: fr, slp: slpFr },
  id: { forms: id, slp: slpId },
  it: { forms: it, slp: slpIt },
  ko: { forms: ko, slp: slpKo },
  'pt-BR': { forms: ptBR, slp: slpPtBR },
  ru: { forms: ru, slp: slpRu },
  tr: { forms: tr, slp: slpTr },
  uk: { forms: uk, slp: slpUk },
  vi: { forms: vi, slp: slpVi },
  'zh-CN': { forms: zhCN, slp: slpZhCN },
  'zh-TW': { forms: zhTW, slp: slpZhTW },
};

export async function loadCloudMessages(locale: Locale): Promise<MessageTree> {
  return TRANSLATED[locale] ?? {};
}
