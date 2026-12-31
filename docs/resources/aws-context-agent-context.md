---
generated: true
---

# AWSContextAgentContext


## Resource

```text
AWSContextAgentContext
```

## Properties


- `ARN`: The ARN of the agent context
- `CreatedAt`: The time that the agent context was created
- `Description`: The description of the agent context
- `ID`: The ID of the agent context
- `Name`: The name of the agent context
- `Status`: The status of the agent context when it was listed
- `UpdatedAt`: The time that the agent context was last updated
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

