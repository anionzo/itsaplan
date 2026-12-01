import type { Locale } from '@/i18n/locales';
import type { MessageTree } from '@/i18n/messages';
import en from './messages/en.json';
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

// The messages this build adds, through the cloud seam: the `forms` namespace of the
// public intake forms. English merges into the typed catalogue; another language
// returns its own tree, and a missing key falls back to English.
export const cloudMessages = { forms: en };

const TRANSLATED: Partial<Record<Locale, MessageTree>> = {
  ar: { forms: ar },
  'es-ES': { forms: esES },
  fa: { forms: fa },
  fr: { forms: fr },
  id: { forms: id },
  it: { forms: it },
  ko: { forms: ko },
  'pt-BR': { forms: ptBR },
  ru: { forms: ru },
  tr: { forms: tr },
  uk: { forms: uk },
  vi: { forms: vi },
  'zh-CN': { forms: zhCN },
  'zh-TW': { forms: zhTW },
};

export async function loadCloudMessages(locale: Locale): Promise<MessageTree> {
  return TRANSLATED[locale] ?? {};
}
