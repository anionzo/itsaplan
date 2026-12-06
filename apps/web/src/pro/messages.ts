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
export const cloudMessages = {
  forms: en,
  slp: slpEn,
  sections: { settings: slpEn.navSections },
};

const TRANSLATED: Partial<Record<Locale, MessageTree>> = {
  ar: { forms: ar, slp: slpAr, sections: { settings: slpAr.navSections } },
  'es-ES': { forms: esES, slp: slpEsES, sections: { settings: slpEsES.navSections } },
  fa: { forms: fa, slp: slpFa, sections: { settings: slpFa.navSections } },
  fr: { forms: fr, slp: slpFr, sections: { settings: slpFr.navSections } },
  id: { forms: id, slp: slpId, sections: { settings: slpId.navSections } },
  it: { forms: it, slp: slpIt, sections: { settings: slpIt.navSections } },
  ko: { forms: ko, slp: slpKo, sections: { settings: slpKo.navSections } },
  'pt-BR': { forms: ptBR, slp: slpPtBR, sections: { settings: slpPtBR.navSections } },
  ru: { forms: ru, slp: slpRu, sections: { settings: slpRu.navSections } },
  tr: { forms: tr, slp: slpTr, sections: { settings: slpTr.navSections } },
  uk: { forms: uk, slp: slpUk, sections: { settings: slpUk.navSections } },
  vi: { forms: vi, slp: slpVi, sections: { settings: slpVi.navSections } },
  'zh-CN': { forms: zhCN, slp: slpZhCN, sections: { settings: slpZhCN.navSections } },
  'zh-TW': { forms: zhTW, slp: slpZhTW, sections: { settings: slpZhTW.navSections } },
};

export async function loadCloudMessages(locale: Locale): Promise<MessageTree> {
  return TRANSLATED[locale] ?? {};
}
