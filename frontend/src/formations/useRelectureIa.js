import { useState } from 'react'
import { appliquerProposition, evenementRelecture, MESSAGE_IA_INDISPONIBLE, MODIFIE, proposerFormation, proposerProgramme, remplacerBloc } from './serviceIA'

// SCRUM-308, SCRUM-309 : état de la proposition de l'IA dans l'écran Nouvelle formation. Les blocs à relire et les
// sources sont dans la formation (enregistrés avec elle) ; ici : nom du document, nombre de blocs proposés et demande
// gardée pour « Proposer une autre version », champs modifiés par le gestionnaire (« Modifié par vous », RG5), modalité
// choisie à la main (RG8 de SCRUM-308 : envoyée à l'IA seulement dans ce cas).
export function useRelectureIa(form, setForm, toast) {
  const [contexte, setContexte] = useState(null)
  const [modifies, setModifies] = useState([])
  // Brouillon rouvert avec des blocs à relire : le bandeau reste affiché une fois les derniers validés
  const [relectureVue, setRelectureVue] = useState(false)
  const [modaliteChoisie, setModaliteChoisie] = useState(false)

  const aRelire = form?.iaARelire || []
  const actif = contexte || aRelire.length || relectureVue
  const marques = actif ? { blocs: aRelire, sources: form.iaSources || {}, nomSource: contexte ? contexte.nomSource : undefined, modifies } : null
  const codeSource = (k) => (modifies.includes(k) ? MODIFIE : form?.iaSources?.[k])

  // RG5 : un champ proposé modifié par le gestionnaire perd sa source IA
  const marquerModifie = (k) => {
    if (!form.iaSources?.[k]) return
    setModifies((m) => (m.includes(k) ? m : [...m, k]))
    setForm((f) => { const iaSources = { ...f.iaSources }; delete iaSources[k]; return { ...f, iaSources } })
  }
  // SCRUM-308 : la proposition remplit le formulaire, sans rien enregistrer (RG9)
  const recevoirProposition = (p, demande) => {
    const { form: suite, contexte: nouveau } = appliquerProposition(form, p)
    setForm(suite); setContexte({ ...nouveau, demande }); setModifies([])
  }
  // « Valider ce bloc » et « Tout accepter » (RG3, RG4) ; journalisés à l'enregistrement
  const validerBlocs = (blocs, action) => {
    setRelectureVue(true)
    setForm((f) => ({ ...f, iaARelire: f.iaARelire.filter((b) => !blocs.includes(b)), iaJournal: [...(f.iaJournal || []), evenementRelecture(action, blocs)] }))
  }
  const toutAccepter = () => { validerBlocs(aRelire, 'TOUT_ACCEPTER'); toast('Blocs proposés acceptés') }
  // RG2 : une autre version d'un bloc, avec le document ou le texte d'origine gardé dans la page
  const autreVersion = async (bloc) => {
    try {
      const p = await proposerFormation({ ...contexte.demande, form, modaliteChoisie, bloc })
      const suite = remplacerBloc(form, bloc, p)
      if (!suite) { toast('L’IA n’a pas proposé d’autre version pour ce bloc.'); return }
      const cles = new Set([...Object.keys(p.valeurs), ...(bloc === 'objectifs' ? ['objectifs'] : [])])
      setForm(suite); setModifies((m) => m.filter((k) => !cles.has(k)))
    } catch (e) {
      toast(e.champs ? Object.values(e.champs)[0] : e.message || MESSAGE_IA_INDISPONIBLE)
    }
  }

  // SCRUM-310 (RG1) : programme vide : les séquences proposées par l'IA, à relire (« Valider le programme »)
  const proposerSequences = async () => {
    try {
      const modules = await proposerProgramme({ form, demande: contexte?.demande })
      setForm((f) => ({ ...f, values: { ...f.values, modules }, iaARelire: [...new Set([...(f.iaARelire || []), 'programme'])] }))
    } catch (e) {
      toast(e.champs ? Object.values(e.champs)[0] : e.message || MESSAGE_IA_INDISPONIBLE)
    }
  }

  return { contexte, marques, proposerSequences, aRelire, codeSource, modaliteChoisie, choisirModalite: () => setModaliteChoisie(true), marquerModifie,
    recevoirProposition, validerBlocs, toutAccepter, autreVersion: contexte?.demande ? autreVersion : undefined }
}
