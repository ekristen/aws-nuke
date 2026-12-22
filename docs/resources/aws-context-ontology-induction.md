---
generated: true
---

# AWSContextOntologyInduction


## Resource

```text
AWSContextOntologyInduction
```

## Properties


- `ARN`: The ARN of the ontology induction
- `CreatedAt`: The time that the ontology induction was created
- `ID`: The ID of the ontology induction
- `OntologyID`: The ID of the ontology the induction created, once it is a draft
- `OntologyName`: The name the induction gives the ontology it creates
- `Status`: The status of the ontology induction when it was listed
- `UpdatedAt`: The time that the ontology induction was last updated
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

