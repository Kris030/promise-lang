import "./promise-lang"

PromiseAttachment returns PromiseAttachment:
    attachment=(
        NamedPromiseAttachment |
        AnonymPromiseAttachment
    )
;

NamedPromiseAttachment returns NamedPromiseAttachment:
    promise=[NamedPromiseDeclaration:ID]
    
    ArgumentExpressionList?
;

AnonymPromiseAttachment returns AnonymPromiseAttachment:
    '{' expr=Expression '}'
;
