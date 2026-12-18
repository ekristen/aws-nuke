---
generated: true
---

# AgentRegistryPublisherAssociation


## Resource

```text
AgentRegistryPublisherAssociation
```

## Properties


- `PublicIdentifier`: The public identifier assigned to the registry record
- `PublisherARN`: The ARN of the publisher
- `RecordARN`: The ARN of the associated registry record
- `RecordOwnerAccountID`: The ID of the account that owns the registry record
- `Status`: The status of the association

!!! note - Using Properties
    Properties are what [Filters](../config-filtering.md) are written against in your configuration. You use the property
    names to write filters for what you want to **keep** and omit from the nuke process.

### String Property

The string representation of a resource is generally the value of the Name, ID or ARN field of the resource. Not all
resources support properties. To write a filter against the string representation, simply omit the `property` field in
the filter.

The string value is always what is used in the output of the log format when a resource is identified.

