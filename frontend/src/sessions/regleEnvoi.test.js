import { describe, expect, it } from 'vitest'
import {
  envoiComplet, etapesVisibles, filtrerElements, messageProgramme, messageSansEmail, suggestionsDates,
} from './regleEnvoi'

// SCRUM-170 : règles du panneau « Ajouter un envoi »
describe('Suggestions de dates (étape « Quand ? »)', () => {
  it('calculées à partir du début et de la fin de la session', () => {
    expect(suggestionsDates({ date_debut: '2026-12-03', date_fin: '2026-12-05' })).toEqual([
      { libelle: '1 mois avant', date: '2026-11-03' },
      { libelle: '1 semaine avant', date: '2026-11-26' },
      { libelle: 'Veille', date: '2026-12-02' },
      { libelle: '1er jour', date: '2026-12-03' },
      { libelle: 'Dernier jour', date: '2026-12-05' },
      { libelle: '2 mois après', date: '2027-02-05' },
    ])
  })

  it('jour du mois ramené au dernier jour quand il n’existe pas', () => {
    const [unMois, , , , , deuxMois] = suggestionsDates({ date_debut: '2027-03-31', date_fin: '2026-12-31' })
    expect(unMois.date).toBe('2027-02-28')
    expect(deuxMois.date).toBe('2027-02-28')
  })
})

describe('Étapes et envoi complet', () => {
  const plein = { elements: [{}], destinataires: [{ email: 'a@b.fr' }], date: '2026-12-02', heure: '09:00', mode: 'RAPPEL' }

  it('chaque étape s’affiche quand la précédente est remplie', () => {
    expect(etapesVisibles({ ...plein, elements: [] })).toEqual({ deux: false, trois: false, quatre: false })
    expect(etapesVisibles({ ...plein, destinataires: [] })).toEqual({ deux: true, trois: false, quatre: false })
    expect(etapesVisibles({ ...plein, date: '' })).toEqual({ deux: true, trois: true, quatre: false })
    expect(etapesVisibles(plein)).toEqual({ deux: true, trois: true, quatre: true })
  })

  it('complet seulement avec les 4 étapes et des destinataires qui ont tous une adresse', () => {
    expect(envoiComplet(plein)).toBe(true)
    for (const manque of [{ elements: [] }, { destinataires: [] }, { date: '' }, { heure: '' }, { mode: '' },
      { destinataires: [{ email: 'a@b.fr' }, { email: '' }] }]) {
      expect(envoiComplet({ ...plein, ...manque })).toBe(false)
    }
  })
})

describe('Messages et recherche', () => {
  it('message des destinataires sans adresse e-mail, au singulier et au pluriel', () => {
    expect(messageSansEmail([])).toBeNull()
    expect(messageSansEmail(['Thomas Petit', 'Société Durand'])).toBe('2 destinataires n’ont pas d’adresse e-mail : '
      + 'Thomas Petit, Société Durand. Ajoutez leur adresse ou décochez-les pour programmer l’envoi.')
  })

  it('recherche d’éléments sans accents ni majuscules, sans ceux déjà choisis', () => {
    const elements = [{ type: 'DOCUMENT', reference: 'PROGRAMME', nom: 'Programme' },
      { type: 'QUESTIONNAIRE', reference: '7', nom: 'Évaluation à chaud' }]
    expect(filtrerElements(elements, 'evaluation', [])).toEqual([elements[1]])
    expect(filtrerElements(elements, '', [elements[0]])).toEqual([elements[1]])
  })

  it('message de confirmation : ce qui est envoyé, la date, l’heure et le mode', () => {
    expect(messageProgramme({ elements: [{ nom: 'Convocation' }], date: '2026-12-03', heure: '09:00', mode: 'AUTOMATIQUE' }))
      .toBe('"Convocation" programmé le 03/12/2026 à 09:00 (envoi automatique).')
    expect(messageProgramme({ elements: [{ nom: 'A' }, { nom: 'B' }], date: '2026-12-08', heure: '09:00', mode: 'RAPPEL' }))
      .toBe('2 éléments programmés le 08/12/2026 à 09:00 (rappel).')
  })
})
