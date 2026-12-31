import { describe, expect, it } from 'vitest'
import { blocsManquants, correspond, dansOnglet, deuxNoms, ONGLETS, programmeNonCreeASignaler, sessionsAVenir, statut, synthese, texteManque, themesPresents, trier } from './listeFormations'

// Formation minimale au format « maquette » ; sans réponses, les 13 blocs Qualiopi manquent
let id = 0
const formation = (o = {}) => ({ id: ++id, title: 'Formation', duree: '7', modalite: 'Présentiel', statut: 'validee', values: {}, sess: [], ...o })
const programme = { modules: [{ seq: 'Séquence 1', duree: '7', modalite: 'Présentiel', contenu: 'Contenu', activites: 'Ateliers' }] }

describe('Onglets et ordre', () => {
  it('« À compléter » remplace seulement le mot « Incomplètes » : la clé reste « incomplete »', () => {
    expect(ONGLETS).toEqual([['all', 'Toutes'], ['incomplete', 'À compléter'], ['apublier', 'Validées'], ['brouillon', 'Brouillons'], ['archivee', 'Archivées']])
  })

  it('« Toutes » n’affiche pas les archivées ; chaque autre onglet, son statut', () => {
    const archivee = formation({ statut: 'archivee' }), incomplete = formation({ statut: 'incomplete' })
    expect(dansOnglet(archivee, 'all')).toBe(false)
    expect(dansOnglet(archivee, 'archivee')).toBe(true)
    expect(dansOnglet(incomplete, 'all')).toBe(true)
    expect(dansOnglet(incomplete, 'incomplete')).toBe(true)
    expect(dansOnglet(incomplete, 'apublier')).toBe(false)
  })

  it('à compléter d’abord, puis brouillons, puis validées, puis archivées ; ensuite par nom, sans tenir compte des accents', () => {
    const liste = [formation({ title: 'Zèbre', statut: 'validee' }), formation({ title: 'Été', statut: 'brouillon' }), formation({ title: 'Archive', statut: 'archivee' }),
      formation({ title: 'Anglais', statut: 'validee' }), formation({ title: 'Word', statut: 'incomplete' }), formation({ title: 'Agile', statut: 'brouillon' }),
      formation({ title: 'excel', statut: 'incomplete' })]
    expect(trier(liste).map((f) => f.title)).toEqual(['excel', 'Word', 'Agile', 'Été', 'Anglais', 'Zèbre', 'Archive'])
  })

  it('recherche sans tenir compte des majuscules ni des accents', () => {
    const f = formation({ title: "Management d'équipe" })
    expect(correspond(f, 'EQUIPE')).toBe(true)
    expect(correspond(f, '  manag ')).toBe(true)
    expect(correspond(f, 'excel')).toBe(false)
    expect(correspond(f, '')).toBe(true)
  })

  it('thèmes déduits du nom : seulement ceux présents, une fois chacun, par ordre alphabétique ; nom inconnu : « Formation »', () => {
    const liste = [formation({ title: 'Testeur fonctionnel' }), formation({ title: 'Excel avancé' }), formation({ title: 'Testeur automaticien' }), formation({ title: 'Cuisine' })]
    expect(themesPresents(liste)).toEqual([{ code: 'excel', libelle: 'Bureautique' }, { code: 'def', libelle: 'Formation' }, { code: 'test', libelle: 'Test et qualité' }])
  })
})

describe('« Il manque : … »', () => {
  it('2 blocs au plus, puis « et N autres » ; au singulier « et 1 autre »', () => {
    expect(deuxNoms(['Programme'])).toBe('Programme')
    expect(deuxNoms(['Programme', 'Tarif et financement'])).toBe('Programme, Tarif et financement')
    expect(deuxNoms(['Programme', 'Objectifs', 'Satisfaction'])).toBe('Programme, Objectifs et 1 autre')
    expect(deuxNoms(['Programme', 'Objectifs', 'Satisfaction', 'Formateurs', 'Accès et inscription'])).toBe('Programme, Objectifs et 3 autres')
  })

  it('programme non créé : toujours nommé en premier, même quand d’autres blocs manquent avant lui', () => {
    const f = formation({ statut: 'incomplete' })
    expect(blocsManquants(f)).toHaveLength(13)
    expect(blocsManquants(f).slice(0, 3)).toEqual(['Programme', 'Public et prérequis', 'Objectifs'])
    expect(texteManque(f)).toBe('Il manque : Programme, Public et prérequis et 11 autres')
    expect(statut(f)).toEqual({ cls: 'manque', texte: 'Il manque : Programme, Public et prérequis et 11 autres' })
    // La formation à compléter le dit déjà : pas d'étiquette « Programme non créé » en plus
    expect(programmeNonCreeASignaler(f)).toBe(false)
  })

  it('programme non créé sur un brouillon, une archivée ou une validée : l’étiquette « Programme non créé » est gardée', () => {
    for (const st of ['brouillon', 'archivee', 'validee']) expect(programmeNonCreeASignaler(formation({ statut: st }))).toBe(true)
    expect(programmeNonCreeASignaler(formation({ statut: 'brouillon', values: programme }))).toBe(false)
  })

  it('le prix suit le bloc « Tarif et financement » existant (il n’est pas rendu obligatoire en plus)', () => {
    const f = formation({ statut: 'incomplete', values: { ...programme } })
    expect(blocsManquants(f)).toContain('Tarif et financement')
    expect(blocsManquants(f)).not.toContain('Prix')
  })

  it('objectifs non reliés (RG-110-8) : le bloc concerné est nommé ; rien à nommer : phrase générale', () => {
    const f = formation({ statut: 'incomplete', values: { objectifs: ['Animer une réunion'], ...programme } })
    expect(blocsManquants(f)).toContain('Programme')
    const vide = { ...formation({ statut: 'incomplete' }), values: null }
    expect(texteManque(vide)).toMatch(/^Il manque : Programme/)
  })

  it('statut des autres formations : Validée, Brouillon, Archivée', () => {
    expect(statut(formation({ statut: 'validee' }))).toEqual({ cls: 'validee', texte: 'Validée' })
    expect(statut(formation({ statut: 'brouillon' }))).toEqual({ cls: 'brouillon', texte: 'Brouillon' })
    expect(statut(formation({ statut: 'archivee' }))).toEqual({ cls: 'archivee', texte: 'Archivée' })
  })
})

describe('Cadre de synthèse', () => {
  const sess = (debut, fin) => ({ debut, fin, lieu: '', places: '' })
  const jour = new Date().toISOString().slice(0, 10)
  const futur = `${Number(jour.slice(0, 4)) + 1}${jour.slice(4)}`
  const passe = `${Number(jour.slice(0, 4)) - 1}${jour.slice(4)}`

  it('sessions en cours ou à venir seulement, dans l’ordre des dates', () => {
    const f = formation({ sess: [sess(futur, futur), sess(passe, passe), sess(passe, jour)] })
    expect(sessionsAVenir(f).map((s) => s.debut)).toEqual([passe, futur])
  })

  it('compteurs sans les archivées ; les brouillons ne comptent pas dans les formations à compléter', () => {
    const liste = [formation({ title: 'B', statut: 'validee', sess: [sess(futur, futur), sess(passe, passe)] }), formation({ title: 'A', statut: 'validee' }),
      formation({ title: 'Z', statut: 'incomplete', sess: [sess(jour, futur)] }), formation({ title: 'Y', statut: 'incomplete' }), formation({ statut: 'brouillon' }),
      formation({ statut: 'archivee', sess: [sess(futur, futur)] })]
    const s = synthese(liste)
    expect([s.phrase, s.formations, s.validees, s.sessions]).toEqual(['2 formations sont prêtes', 5, 2, 2])
    expect(s.aCompleter.map((f) => f.title)).toEqual(['Y', 'Z'])
  })

  it('phrase au singulier et cas zéro', () => {
    expect(synthese([formation({ statut: 'validee' }), formation({ statut: 'brouillon' })]).phrase).toBe('1 formation est prête')
    expect(synthese([formation({ statut: 'incomplete' }), formation({ statut: 'archivee' })]).phrase).toBe('Aucune formation n’est prête')
    expect(synthese([formation({ statut: 'validee' })]).aCompleter).toEqual([])
  })
})
