import "./promise-lang"

PromiseAttachment returns PromiseAttachment:
    attachment=(
        NamedPromiseAttachment |
        AnonymPromiseAttachment
    )
;

NamedPromiseAttachment returns NamedPromiseAttachment:
    promise=[NamedPromiseDeclaration:ID]
    (
        '(' (args+=Expression (',' args+=Expression)* ','?)? ')'
    )?
;

AnonymPromiseAttachment returns AnonymPromiseAttachment:
    '{' expr=Expression '}'
;
