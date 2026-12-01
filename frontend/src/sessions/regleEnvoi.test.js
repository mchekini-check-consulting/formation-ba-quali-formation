import { describe, expect, it } from 'vitest'
import {
  dateHeurePassee, delaiEnvoi, destinatairesActuels, envoiComplet, etapesVisibles, filtrerElements, libelleMode,
  maintenantParis, messageModifie, messageProgramme, messageSansEmail, nombreEnvois, partiesFrise, resumeDestinataires,
  saisieDepuisEnvoi, suggestionPassee, suggestionsDates,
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

// SCRUM-177 : frise des envois programmés
describe('Frise des envois programmés', () => {
  const session = { date_debut: '2026-12-03', date_fin: '2026-12-05' }

  it('délai par rapport à la session', () => {
    expect(['2026-11-03', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05', '2026-12-07', '2027-02-05']
      .map((d) => delaiEnvoi(d, session))).toEqual(['J-30', 'J-1', '1er jour', 'Jour 2', 'Dernier jour', 'J+2', 'J+62'])
    expect(delaiEnvoi('2026-12-10', { date_debut: '2026-12-10', date_fin: '2026-12-10' })).toBe('1er jour')
  })

  it('trois parties toujours présentes, envois triés par date puis heure ; session d’un jour', () => {
    const e = (id, date, heure) => ({ id, date, heure })
    const parties = partiesFrise([e(1, '2026-12-08', '09:00'), e(2, '2026-12-01', '10:00'), e(3, '2026-12-01', '08:00')], session)
    expect(parties.map((p) => [p.titre, p.envois.map((x) => x.id)])).toEqual([
      ['Avant la formation', [3, 2]], ['Pendant la formation · du 03/12 au 05/12', []], ['Après la formation', [1]]])
    expect(partiesFrise([], { date_debut: '2026-12-10', date_fin: '2026-12-10' })[1].titre).toBe('Pendant la formation · le 10/12')
  })

  it('destinataires par groupe, nombre d’envois et mode', () => {
    const d = (categorie) => ({ categorie })
    expect(resumeDestinataires([d('FORMATEUR'), d('APPRENANT'), d('APPRENANT'), d('ENTREPRISE')]))
      .toBe('Entreprises (1) · Apprenants (2) · Formateurs (1)')
    expect([nombreEnvois(1), nombreEnvois(3)]).toEqual(['1 envoi', '3 envois'])
    expect([libelleMode('AUTOMATIQUE'), libelleMode('RAPPEL'), libelleMode('AUTRE')]).toEqual(['Automatique', 'Me le rappeler', 'AUTRE'])
  })
})

// SCRUM-173 : modifier un envoi
describe('Modifier un envoi', () => {
  it('destinataire sans adresse : « enregistrer » au lieu de « programmer » en modification', () => {
    expect(messageSansEmail(['Thomas Petit'], 'enregistrer')).toBe('1 destinataire n’a pas d’adresse e-mail : Thomas Petit. '
      + 'Ajoutez son adresse ou décochez-le pour enregistrer l’envoi.')
    expect(messageSansEmail(['A', 'B'], 'enregistrer')).toContain('décochez-les pour enregistrer l’envoi.')
    expect(messageSansEmail(['Thomas Petit'])).toContain('décochez-le pour programmer l’envoi.')
  })

  it('message après « Enregistrer », au singulier et au pluriel', () => {
    expect(messageModifie({ elements: [{ nom: 'Convocation' }], date: '2026-12-03', heure: '09:00', mode: 'RAPPEL' }))
      .toBe('"Convocation" modifié, programmé le 03/12/2026 à 09:00 (rappel).')
    expect(messageModifie({ elements: [{}, {}], date: '2026-12-08', heure: '09:00', mode: 'AUTOMATIQUE' }))
      .toBe('2 éléments modifiés, programmés le 08/12/2026 à 09:00 (envoi automatique).')
  })

  it('saisie reprise de l’envoi, adresses mises à jour avec les inscrits actuels', () => {
    const envoi = { id: 1, date: '2026-12-02', heure: '09:00', mode: 'RAPPEL', elements: [{ type: 'DOCUMENT', reference: 'P', nom: 'P', ordre: 0 }],
      destinataires: [{ categorie: 'FORMATEUR', id: 1, nom: 'N', email: '' }, { categorie: 'APPRENANT', id: 2, nom: 'A', email: 'a@b.fr' }] }
    const saisie = saisieDepuisEnvoi(envoi)
    expect(saisie.categories).toEqual(['APPRENANT', 'FORMATEUR'])
    expect(saisie.elements).toEqual([{ type: 'DOCUMENT', reference: 'P', nom: 'P' }])
    const inscrits = { FORMATEUR: [{ categorie: 'FORMATEUR', id: 1, nom: 'N', email: 'n@b.fr' }], APPRENANT: [] }
    expect(destinatairesActuels(saisie.destinataires, inscrits).map((d) => d.email)).toEqual(['n@b.fr', 'a@b.fr'])
  })
})

// Date et heure à venir (heure de Paris)
describe('Date et heure à venir', () => {
  it('heure actuelle à Paris, été comme hiver', () => {
    expect(maintenantParis(new Date('2026-12-01T17:05:00Z'))).toBe('2026-12-01T18:05')
    expect(maintenantParis(new Date('2026-07-01T22:30:00Z'))).toBe('2026-07-02T00:30')
  })

  it('date et heure passées à la minute près ; suggestion passée', () => {
    const maintenant = '2026-12-02T11:00'
    expect([dateHeurePassee('2026-12-02', '10:59', maintenant), dateHeurePassee('2026-12-02', '11:00', maintenant),
      dateHeurePassee('2026-12-02', '11:01', maintenant), dateHeurePassee('', '09:00', maintenant)]).toEqual([true, true, false, false])
    expect([suggestionPassee('2026-12-01', maintenant), suggestionPassee('2026-12-02', maintenant)]).toEqual([true, false])
  })
})
