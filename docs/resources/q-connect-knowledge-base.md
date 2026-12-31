---
generated: true
---

# QConnectKnowledgeBase


## Resource

```text
QConnectKnowledgeBase
```

## Properties


- `ARN`: The ARN of the knowledge base
- `ID`: The identifier of the knowledge base
- `LastModifiedTime`: When the knowledge base was last modified
- `Name`: The name of the knowledge base
- `Status`: The status of the knowledge base
- `Type`: The type of the knowledge base, for example MESSAGE_TEMPLATES
- `tag:<key>:`: This resource has tags with property `Tags`. These are key/value pairs that are
	added as their own property with the prefix of `tag:` (e.g. [tag:example: "value"]) 

!!! note - Using Properties
    Properties are what [Filters](../config-filtering.md) are written against in your configuration. You use the property
    names to write filters for what you want to **keep** and omit from the nuke process.

### String Property

The string representation of a resource is generally the value of the Name, ID or ARN field of the resource. Not all
resources support properties. To write a filter against the string representation, simply omit the `property` field in
the filter.

The string value is always what is used in the output of the log format when a resource is identified.

