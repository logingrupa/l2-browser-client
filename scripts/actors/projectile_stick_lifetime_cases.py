ATTACKER_PRESENT_SENTENCE = 'if attacker:  f = attacker.+0x634'
ATTACKER_FLAG_NAMES_SENTENCE = '2 critical, 4 shield, 8 soulshot'
STICK_ATTACH_SENTENCE = 'attach to the target, SetOwner(target), DamageEffect'
SHIELD_BLOCK_NO_STICK_SENTENCE = 'It replaces the 16 or 2 s, and the projectile does not stick.'
SOULSHOT_SHIELD_ATTACH_SENTENCE = 'That branch does attach the projectile to the target.'
ATTACKED_NOTIFY_KIND_SENTENCE = 'AttackedNotify 0x10627690 (attacker, projectile, kind, ...), kind 1:'
ATTACKED_NOTIFY_FUNCTION = {'name': 'AttackedNotify', 'va': '0x10627690', 'kind': 1, 'reaSentence': ATTACKED_NOTIFY_KIND_SENTENCE}
WRITTEN_FIELD_NAME = {'value': 'LifeSpan', 'reaSentence': "Literals, written to the projectile's LifeSpan (+0xe8) when it hits"}
CONDITION_PREDICATES = {
    'eax-set-before-replay-is-one': {'predicate': 'eax-set-before-replay == 1', 'reaSentence': ATTACKED_NOTIFY_KIND_SENTENCE},
    'attacker-equals-edi-set-before-replay': {'predicate': 'dword [ebp+0x6c] == edi-set-before-replay',
                                              'reaSentence': 'or there is no attacker'},
    'attacker-action-is-throw': {'predicate': 'dword [dword [ebp+0x6c]+0x62c] == 7',
                                 'reaSentence': 'if attacker and attacker.action(+0x62c) != 7: projectile.LifeSpan(+0xe8) = 16.0'},
    'projectile-draw-type-is-mesh': {'predicate': 'byte [dword [ebp+0x70]+0x35] == 2',
                                     'reaSentence': 'else if projectile.DrawType(+0x35) == 2: projectile.LifeSpan = 2.0'},
    'attacker-absent': {'predicate': 'dword [ebp+0x6c] == 0', 'reaSentence': ATTACKER_PRESENT_SENTENCE},
    'soulshot': {'predicate': 'dword [dword [ebp+0x6c]+0x634] & 0x8', 'reaSentence': ATTACKER_FLAG_NAMES_SENTENCE},
    'shield': {'predicate': 'dword [dword [ebp+0x6c]+0x634] & 0x4', 'reaSentence': ATTACKER_FLAG_NAMES_SENTENCE},
    'critical': {'predicate': 'dword [dword [ebp+0x6c]+0x634] & 0x2', 'reaSentence': ATTACKER_FLAG_NAMES_SENTENCE},
}
LIFESPAN_ASSIGNMENT_WALK_START_VA = 0x10627b18
ATTACKER_FLAG_WALK_START_VA = 0x10627e8c
STICK_LIFETIME_CASES = (
    {'case': 'bow-hit', 'reaLiteral': 'arrow, 16 s', 'walkStartVa': LIFESPAN_ASSIGNMENT_WALK_START_VA, 'loadSiteVa': 0x10627b38,
     'reaStoreSiteVa': 0x10627b41,
     'conditionRoutes': (
         {'reaSentence': 'For every attacker whose action is not 7, so for the bow.',
          'conditions': {'eax-set-before-replay-is-one': True, 'attacker-equals-edi-set-before-replay': False,
                         'attacker-action-is-throw': False}},),
     'attachesToTarget': {'value': True, 'reaSentence': STICK_ATTACH_SENTENCE}},
    {'case': 'throw-hit', 'reaLiteral': 'throw, 2 s', 'walkStartVa': LIFESPAN_ASSIGNMENT_WALK_START_VA, 'loadSiteVa': 0x10627b52,
     'reaStoreSiteVa': 0x10627b58,
     'conditionRoutes': (
         {'reaSentence': "If the attacker's action is 7 (throw)",
          'conditions': {'eax-set-before-replay-is-one': True, 'attacker-equals-edi-set-before-replay': False,
                         'attacker-action-is-throw': True, 'projectile-draw-type-is-mesh': True}},
         {'reaSentence': 'or there is no attacker',
          'conditions': {'eax-set-before-replay-is-one': True, 'attacker-equals-edi-set-before-replay': True,
                         'projectile-draw-type-is-mesh': True}}),
     'attachesToTarget': {'value': True, 'reaSentence': STICK_ATTACH_SENTENCE}},
    {'case': 'shield-block', 'reaLiteral': 'shield block, 0.1 s', 'walkStartVa': ATTACKER_FLAG_WALK_START_VA, 'loadSiteVa': 0x106280de,
     'reaStoreSiteVa': None,
     'conditionRoutes': (
         {'reaSentence': 'if f & 4 and not f & 2: projectile.LifeSpan = 0.1',
          'conditions': {'attacker-absent': False, 'soulshot': False, 'shield': True, 'critical': False}},),
     'attachesToTarget': {'value': False, 'reaSentence': SHIELD_BLOCK_NO_STICK_SENTENCE}},
    {'case': 'shield-block-critical', 'reaLiteral': 'shield block with critical, 0.1 s', 'walkStartVa': ATTACKER_FLAG_WALK_START_VA,
     'loadSiteVa': 0x10628100, 'reaStoreSiteVa': None,
     'conditionRoutes': (
         {'reaSentence': 'if f & 4 and f & 2: projectile.LifeSpan = 0.1',
          'conditions': {'attacker-absent': False, 'soulshot': False, 'shield': True, 'critical': True}},),
     'attachesToTarget': {'value': False, 'reaSentence': SHIELD_BLOCK_NO_STICK_SENTENCE}},
    {'case': 'shield-block-soulshot', 'reaLiteral': 'shield block with soulshot, 0.01 s', 'walkStartVa': ATTACKER_FLAG_WALK_START_VA,
     'loadSiteVa': 0x10627ead, 'reaStoreSiteVa': None,
     'conditionRoutes': (
         {'reaSentence': 'if f & 8: if f & 4: projectile.LifeSpan = 0.01',
          'conditions': {'attacker-absent': False, 'soulshot': True, 'shield': True}},),
     'attachesToTarget': {'value': True, 'reaSentence': SOULSHOT_SHIELD_ATTACH_SENTENCE}},
)
