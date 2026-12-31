---
generated: true
---

# AWSContextOntology


## Resource

```text
AWSContextOntology
```

## Properties


- `ARN`: The ARN of the ontology
- `Description`: The description of the ontology
- `ID`: The ID of the ontology
- `Name`: The name of the ontology
- `OntologyInductionID`: The ID of the ontology induction that created the ontology
- `PublishedAt`: The time that the current version of the ontology was published
- `Status`: The status of the ontology (DRAFT or PUBLISHED)
- `UpdatedAt`: The time that the ontology was last updated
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

### DependsOn

!!! important - Experimental Feature
    This resource depends on a resource using the experimental feature. This means that the resource will
    only be deleted if all the resources of a particular type are deleted first or reach a terminal state.

- [AWSContextAgentContext](./aws-context-agent-context.md)
- [AWSContextOntologyInduction](./aws-context-ontology-induction.md)

