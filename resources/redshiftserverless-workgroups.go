package resources

import (
	"context"
	"errors"

	"github.com/gotidy/ptr"

	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/service/redshiftserverless"
	rstypes "github.com/aws/aws-sdk-go-v2/service/redshiftserverless/types"

	liberrors "github.com/ekristen/libnuke/pkg/errors"
	"github.com/ekristen/libnuke/pkg/registry"
	"github.com/ekristen/libnuke/pkg/resource"
	"github.com/ekristen/libnuke/pkg/types"

	"github.com/ekristen/aws-nuke/v3/pkg/nuke"
)

type RedshiftServerlessWorkgroup struct {
	svc       RedshiftServerlessAPI
	workgroup *rstypes.Workgroup
}

const RedshiftServerlessWorkgroupResource = "RedshiftServerlessWorkgroup"

func init() {
	registry.Register(&registry.Registration{
		Name:     RedshiftServerlessWorkgroupResource,
		Scope:    nuke.Account,
		Resource: &RedshiftServerlessWorkgroup{},
		Lister:   &RedshiftServerlessWorkgroupLister{},
	})
}

type RedshiftServerlessWorkgroupLister struct {
	svc RedshiftServerlessAPI
}

func (l *RedshiftServerlessWorkgroupLister) List(ctx context.Context, o interface{}) ([]resource.Resource, error) {
	svc := l.svc
	if svc == nil {
		opts := o.(*nuke.ListerOpts)
		svc = redshiftserverless.NewFromConfig(*opts.Config)
	}

	resources := make([]resource.Resource, 0)

	params := &redshiftserverless.ListWorkgroupsInput{
		MaxResults: aws.Int32(100),
	}

	paginator := redshiftserverless.NewListWorkgroupsPaginator(svc, params)

	for paginator.HasMorePages() {
		output, err := paginator.NextPage(ctx)
		if err != nil {
			return nil, err
		}

		for i := range output.Workgroups {
			resources = append(resources, &RedshiftServerlessWorkgroup{
				svc:       svc,
				workgroup: &output.Workgroups[i],
			})
		}
	}

	return resources, nil
}

func (w *RedshiftServerlessWorkgroup) Properties() types.Properties {
	properties := types.NewProperties().
		Set("CreationDate", w.workgroup.CreationDate).
		Set("Namespace", w.workgroup.NamespaceName).
		Set("WorkgroupName", w.workgroup.WorkgroupName)

	return properties
}

func (w *RedshiftServerlessWorkgroup) Remove(ctx context.Context) error {
	// A registered namespace can only be deregistered while it has a workgroup.
	registered, err := w.namespaceRegistered(ctx)
	if err != nil {
		return err
	}

	if registered {
		return liberrors.ErrHoldResource("waiting for namespace lake formation deregistration")
	}

	_, err = w.svc.DeleteWorkgroup(ctx, &redshiftserverless.DeleteWorkgroupInput{
		WorkgroupName: w.workgroup.WorkgroupName,
	})

	return err
}

func (w *RedshiftServerlessWorkgroup) String() string {
	return ptr.ToString(w.workgroup.WorkgroupName)
}

// namespaceRegistered reports whether the workgroup's namespace is registered with Lake Formation.
func (w *RedshiftServerlessWorkgroup) namespaceRegistered(ctx context.Context) (bool, error) {
	resp, err := w.svc.GetNamespace(ctx, &redshiftserverless.GetNamespaceInput{
		NamespaceName: w.workgroup.NamespaceName,
	})
	if err != nil {
		var notFound *rstypes.ResourceNotFoundException
		if errors.As(err, &notFound) {
			return false, nil
		}

		return false, err
	}

	return resp.Namespace != nil &&
		ptr.ToString(resp.Namespace.LakehouseRegistrationStatus) == lakehouseRegistrationStatusRegistered, nil
}
