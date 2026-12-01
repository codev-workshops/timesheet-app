"""Independent, contextual person-entity check for scrubbed descriptions."""

import re

_WORD = r"[^\W\d_]+(?:['’-][^\W\d_]+)*"
_FULL_NAME = rf"{_WORD}(?: +{_WORD}){{1,2}}"
_PARTIAL_NAME = rf"<(?:NAME|PERSON)> +{_WORD}"
_PERSON = rf"(?:{_FULL_NAME}|{_PARTIAL_NAME})"
_PIPELINE_RESPONSE = rf"{_WORD}(?: +{_WORD})? +pipeline +responded\b"
_PERSON_ENTITY = re.compile(
    rf"\b(?:attendee|recipient|assignee|contact name|name) *: *{_PERSON}(?!\w)"
    rf"|(?:^|[.!?;] +)(?!{_PIPELINE_RESPONSE}){_PERSON} +(?:said|replied|responded)\b",
    re.IGNORECASE,
)


def has_person_entity(text: str) -> bool:
    return _PERSON_ENTITY.search(text) is not None
