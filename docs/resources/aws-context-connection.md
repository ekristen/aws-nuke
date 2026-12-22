---
generated: true
---

# AWSContextConnection


## Resource

```text
AWSContextConnection
```

## Properties


- `ARN`: The ARN of the connection
- `CreatedAt`: The time that the connection was created
- `ID`: The ID of the connection
- `Name`: The name of the connection
- `Status`: The status of the connection when it was listed
- `Type`: The type of data source the connection reads from
- `UpdatedAt`: The time that the connection was last updated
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

